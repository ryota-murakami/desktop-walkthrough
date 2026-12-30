// Annotations (issue 319): a few words beside what they are about, written one character at a time, with the Guide pointer
// on it. `dw annotate` gives a whole script; a Side answer (issue 320) gives one that grows while it is read.
// Everything on screen is worked out from one clock in AnnotationStage.step, so the acting check can put it anywhere in time.
// Every place is in screen points from the top left of the display: the stage's panel covers the display and is flipped.
import AppKit

let annotateDir = "\(bridgeDir)/annotate"
let annotateShownDir = "\(bridgeDir)/annotate-shown"

/// The clock of the Annotations, in seconds. The acting check sets it.
var annotationClock: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }

/// A request of `dw annotate` (`bridge/annotate/<ms>-<id>.json`).
struct AnnotateRequest: Decodable {
    let v: Int
    let id: String
    let text: String
    /// The window that names are looked for in; the frontmost one without it.
    var window: Int?
    var shot: AnnotationShot?
    /// The demonstration it runs in: without one no other app is scrolled.
    var demonstration: String?
}

/// How far a request is (`bridge/annotate-shown/<id>.json`), for the `dw annotate` that waits.
struct AnnotateReceipt: Encodable, Equatable {
    struct Miss: Encodable, Equatable { let line: String, why: String, near: [String] }
    let id: String
    var drawn = 0
    var written = 0
    var missing: [Miss] = []
    var state = "writing"
    var why: String?
}

/// What an Annotation holds on to.
enum AnnotationHold {
    /// A thing in another app.
    case app(ScreenTarget)
    /// A block of an Explainer page.
    case page(Int, block: Int)
    /// A place on the display that nobody could name yet, and the point that is meant.
    case place(CGRect, at: CGPoint)
    /// Words without a place.
    case none
}

/// Where a held thing is at a look.
enum AnnotationLookResult: Equatable {
    case at(CGRect)
    /// Out of its scroll area.
    case outOfView
    /// Another window lies over it, or its window is on another Space.
    case covered
    case gone

    var isInSight: Bool { if case .at = self { true } else { false } }
    /// Where it is, nil while it is not in sight.
    var place: CGRect? { if case .at(let place) = self { place } else { nil } }
}

/// Where the stage finds things. The acting check puts its own in place.
struct AnnotationWorld {
    /// One search for all of the names in a window, or in those in sight. The last argument hears of each as it is known.
    var find: ([ScreenTargets.Wanted], Int?, (Int, Result<ScreenTarget, ScreenTargets.Missing>) -> Void) -> Void = { ScreenTargets.find($0, in: $1, tell: $2) }
    var at: (CGRect, CGPoint) -> ScreenTarget? = { ScreenTargets.at($0, point: $1) }
    /// Where a thing is, and the page it is on as far as that is in view.
    var look: (ScreenTarget) -> (result: AnnotationLookResult, page: CGRect?) = { ScreenTargets.look(at: $0) }
    /// Brings a thing into view. Its second argument is asked before each step whether it may go on. The third hears before the
    /// scroll where the thing will stand, when that is known.
    var scroll: (ScreenTarget, @escaping () -> Bool, @escaping (CGRect) -> Void) -> CGRect? = { ScreenTargets.scrollIntoView($0, while: $1, planned: $2) }
    /// What a ref of the list stands for that went with the question (`@e10`, `@m4`).
    /// Asked for on the main thread with the question's id; the look itself runs off it.
    var list: (_ question: String) -> (String) -> ElementList.Found = { _ in { _ in .unknown } }
    /// Where a thing out of view would come from.
    var edge: (ScreenTarget) -> CGRect? = { ScreenTargets.edge(of: $0) }
    /// How much of a place differs between two pictures of one window, from 0 to 1; nil when one cannot be read.
    var change: (_ shot: AnnotationShot, _ pixel: CGPoint) -> Double? = { ScreenPicture.change($0, at: $1) }
    /// Whether the window of a picture is the one at a point, where it was then.
    var isThere: (_ shot: AnnotationShot, _ point: CGPoint) -> Bool = { ScreenPicture.isThere($0, at: $1) }
    /// Since when the second picture lies there; nil while there is none.
    var takenAt: (_ shot: AnnotationShot) -> Date? = { $0.now.flatMap(mtime) }
    /// Asks the Bridge for another one, for the question with this id.
    var takeAgain: (String) -> Void = { _ in }
    /// The user's pointer.
    var mouse: () -> CGPoint = { CGEvent(source: nil)?.location ?? .zero }
    /// The window of the HUD that takes a click at a point; nil where an app or the desktop does. Asked on the main thread.
    var own: (CGPoint) -> NSWindow? = { point in
        guard let height = NSScreen.main?.frame.maxY else { return nil }
        return NSApp.window(withWindowNumber: NSWindow.windowNumber(at: NSPoint(x: point.x, y: height - point.y), belowWindowWithWindowNumber: 0))
    }
    /// How often the user typed and clicked, and the app in front.
    var input: () -> (keys: UInt32, clicks: UInt32, front: pid_t) = {
        func count(_ type: CGEventType) -> UInt32 { CGEventSource.counterForEventType(.combinedSessionState, eventType: type) }
        return (count(.keyDown), count(.leftMouseDown) &+ count(.rightMouseDown), NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0)
    }
}

/// One Annotation that is out.
private final class ShownAnnotation {
    let index: Int
    let part: AnnotationScript.Part
    let view: AnnotationView
    var hold: AnnotationHold
    /// Where its target was at the last two looks: between them it is drawn on the way, so that it goes along softly.
    var targetFrom: CGRect?, targetTo: CGRect?, lookedAt: TimeInterval = 0
    /// The block's corner from the target's; from the display's without one.
    var offset = CGPoint.zero
    /// Another place it goes to, once: the way it still has to go.
    var shift: (by: CGPoint, since: TimeInterval)?
    var reserved = CGSize.zero, columns = AnnotationRule.columns[0]
    var rows: [String] = []
    /// On its player's clock: when its first character is due, when its last one came.
    let wordsBegin: Double
    var writtenAt: Double?
    /// How far its characters are, and when that was worked out last.
    var progress = 0.0, steppedAt: Double?
    /// On the stage's clock.
    var leavingSince: TimeInterval?
    var hiddenSince: TimeInterval?
    var isLooking = false
    /// The web page the target is on, as far as it is in view. It moves with its window.
    var page: CGRect?
    /// What a browser said last about the target's place, and when that changed ({@link AnnotationStage.scrolled}).
    var told: (place: CGRect, since: TimeInterval)?
    /// Until then the HUD's own turns of the wheel brought its target to where it stands: they do not move it.
    var ownScrollEnds = -Double.infinity

    init(index: Int, part: AnnotationScript.Part, view: AnnotationView, hold: AnnotationHold, wordsBegin: Double) {
        (self.index, self.part, self.view, self.hold, self.wordsBegin) = (index, part, view, hold, wordsBegin)
    }

    var total: Int { rows.reduce(0) { $0 + $1.count } }
    var counts: [Int] { AnnotationRule.written(rows, count: Int(progress + 1e-6)) }

    func target(at now: TimeInterval) -> CGRect? {
        guard let targetTo else { return nil }
        guard let targetFrom, targetFrom != targetTo else { return targetTo }
        let share = CGFloat(min(max((now - lookedAt) / AnnotationStage.lookEvery, 0), 1))
        func mix(_ a: CGFloat, _ b: CGFloat) -> CGFloat { a + (b - a) * share }
        return CGRect(x: mix(targetFrom.minX, targetTo.minX), y: mix(targetFrom.minY, targetTo.minY),
                      width: mix(targetFrom.width, targetTo.width), height: mix(targetFrom.height, targetTo.height))
    }

    /// The place its block has, its whole room.
    func place(at now: TimeInterval) -> CGRect {
        let corner = target(at: now)?.origin ?? .zero
        var origin = CGPoint(x: corner.x + offset.x, y: corner.y + offset.y)
        if let shift {
            let left = 1 - AnnotationRule.ease((now - shift.since) / 0.25)
            origin.x -= shift.by.x * left
            origin.y -= shift.by.y * left
        }
        return CGRect(origin: origin, size: reserved)
    }
}

/// Plays one script: a request of `dw annotate`, or a Side answer.
private final class AnnotationPlayer {
    enum Source { case script, answer }
    enum Lookup { case looking(since: Double), found(AnnotationHold, CGRect?), missing(ScreenTargetMiss, near: [String]) }

    let source: Source
    /// The window that names are looked for in; the frontmost one without it.
    var window: Int?
    var shot: AnnotationShot?
    let demonstration: String?
    /// Parts whose place was on the screen when the user asked and is not any more: their words say so.
    var goneParts: Set<Int> = []
    var script: AnnotationScript
    var isWhole: Bool
    var receipt: AnnotateReceipt
    /// Stands still while the other source has the word.
    var clock = 0.0
    /// The Annotation to begin next.
    var next = 0
    /// When its first character may come, on the clock.
    var due = 0.0
    var lookups: [Int: Lookup] = [:]
    /// A look at the next target is under way, and it was found out of view: it is scrolled once the words before were read.
    var isLooking = false, needsScroll = false
    /// Where the parts that are still to come have their targets, as far as it is known, and the things that were found there.
    var ahead: [Int: CGRect] = [:], thingsAhead: [Int: ScreenTarget] = [:]
    /// The parts that were asked for, and how many of those questions have no answer yet.
    var asksAhead: Set<Int> = [], unanswered = 0
    /// Two pictures of its window are compared, the second one was asked for, and since when the part that is next waits for it.
    var isComparing = false, hasAsked = false
    var comparesSince: (index: Int, at: Date)?
    var out: [ShownAnnotation] = []
    let pointer: GuidePointerView
    let dot = AnnotationDot()
    /// The ways of the pointer and of the dot: from where, since when, for how long.
    var pointerWay: (from: CGPoint, since: Double, takes: Double)?
    var dotWay: (from: CGPoint, since: Double, takes: Double)?
    /// Where the dot waits while a name is looked for, or for the first word of a Side answer.
    var waitingDot: (at: CGPoint, since: Double)?
    /// The dot tells that somebody is at work: it grows and shrinks once a second.
    var isPulsing = false
    /// The number of the copy that writes ({@link SideAnswer.attempt}).
    var attempt = 0
    /// Asked after Stop was pressed: that Stop does not end it.
    var isUnderStop = false
    /// A few words beside the dot about the answer itself, and since when they stand there.
    let note = AnnotationNote()
    var notedAt: Double?
    var pointerAt: CGPoint?
    var dotAt: CGPoint?
    var isEnded = false

    init(id: String, source: Source, script: AnnotationScript, isWhole: Bool, window: Int?, shot: AnnotationShot?, demonstration: String?, zoom: CGFloat) {
        (self.source, self.script, self.isWhole) = (source, script, isWhole)
        (self.window, self.shot, self.demonstration) = (window, shot, demonstration)
        receipt = AnnotateReceipt(id: id)
        pointer = GuidePointerView(zoom: min(zoom, 1.4))
        pointer.isHidden = true
        dot.isHidden = true
    }

    /// The words of a part, with what became of its place once they are whole.
    func words(_ index: Int, isWhole: Bool) -> [String] {
        script.parts[index].words + (isWhole && goneParts.contains(index) ? [QuestionFieldRule.notOnScreen] : [])
    }

    /// The one that is being written or read.
    var current: ShownAnnotation? { out.last { $0.leavingSince == nil } }
    /// Every word that comes was read: the other source may go on, and a click takes the words away.
    var isRead: Bool { (isEnded || isWhole && next >= script.parts.count) && clock >= due }
}

/// Shows Annotations and the Guide pointer on a panel of their own.
///
/// Why it exists: the user asks "where is that?" or reads along, and the answer belongs beside the thing, not in a window of
/// its own. Requests are read by the HUD's fast timer ({@link HUD.updateAnnotations}); the drawing runs on the display's
/// refresh while something moves.
final class AnnotationStage {
    /// How often a target is looked at again.
    static let lookEvery = 0.1

    let panel = ReadingPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
    var world = AnnotationWorld()
    /// The usable part of the display, and the HUD's surfaces in sight.
    var area: () -> CGRect = { .zero }
    var surfaces: () -> [CGRect] = { [] }
    /// The Explainer while it is in sight: words beside a thing in an app leave it free where they can.
    var page: () -> CGRect? = { nil }
    /// Whether the user lets the agent's words show (`annotation.on`). A Side answer shows all the same.
    var isOn: () -> Bool = { settings.isOn("annotation.on") }
    /// Whether the agent has the Mac: nothing in an app is scrolled then, or its next action would miss.
    var isDemonstrating: () -> Bool = { false }
    /// Whether a window of the HUD is the Explainer's.
    var isPage: (NSWindow) -> Bool = { _ in false }
    /// Scrolls a block of a page into view and says where it is then.
    var showBlock: (_ page: Int, _ block: Int, _ scrolls: Bool, _ then: @escaping (AnnotationLookResult) -> Void) -> Void = { _, _, _, then in then(.gone) }
    /// How long a scroll takes and a browser needs after it to say where things are: a target on its way is not looked at.
    private static let scrollSettles = 0.9
    var look = AnnotationLook()

    private let root = StageView()
    private var players: [AnnotationPlayer] = []
    private var link: CADisplayLink?
    private var last: TimeInterval?
    private var folderStamp: Date?
    private var inputBefore: (keys: UInt32, clicks: UInt32)?
    /// How far the user scrolled in the last moments, and where, while an Annotation stands on a web page.
    private var wheels: [(at: TimeInterval, by: CGPoint, place: CGPoint, isOwn: Bool)] = []
    private var wheelMonitor: Any?
    /// Finding and scrolling take up to some seconds. What is out is looked at beside them, or it would stay over a window
    /// that came in front.
    private let work = DispatchQueue(label: "annotation.targets", qos: .userInteractive)
    private let looks = DispatchQueue(label: "annotation.looks", qos: .userInteractive)
    /// The targets of the parts to come are found beside the next one, which must not wait for them.
    private let others = DispatchQueue(label: "annotation.others", qos: .userInitiated)
    /// How long the first block waits for the places of those that come after it, in seconds.
    private static let longestWait = 0.6

    private final class StageView: NSView {
        override var isFlipped: Bool { true }
        override func hitTest(_ point: NSPoint) -> NSView? { nil }
    }

    init() {
        panel.level = .statusBar
        panel.collectionBehavior = stageCollectionBehavior
        panel.ignoresMouseEvents = true
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        root.wantsLayer = true
        panel.contentView = root
    }

    // MARK: what is out

    /// The newest target that is out and what names it, for Dimming: what is pointed at is never dark.
    var explained: (id: String, target: CGRect)? {
        for player in players.reversed() {
            if let shown = player.current, shown.hiddenSince == nil, let target = shown.targetTo { return ("\(player.receipt.id) \(shown.index)", target) }
        }
        return nil
    }

    var isEmpty: Bool { players.isEmpty }

    // MARK: requests

    /// Read what `dw annotate` asked for since the last look. Called by the HUD's 0.03 s timer.
    func poll(isStopped: Bool, isHidden: Bool) {
        // Asked under a Stop, an answer outlives that one and no later one
        if !isStopped { players.forEach { $0.isUnderStop = false } }
        if isStopped || isHidden {
            let why = isStopped ? "stop" : "hidden"
            // Asked while Stop is on: the agent stands still, and the user may ask all the same
            let over = players.filter { isHidden || !$0.isUnderStop }
            for player in over { end(player, why: why) }
            over.forEach { $0.out.forEach { $0.view.removeFromSuperview() } }
            over.forEach(drop)
            players.removeAll { player in over.contains { $0 === player } }
        }
        let stamp = mtime(annotateDir)
        if stamp != folderStamp {
            folderStamp = stamp
            takeRequests(refusing: isStopped ? "stop" : isHidden ? "hidden" : nil)
        }
        // The display's refresh does not come to a panel on another Space
        if link == nil || annotationClock() - (last ?? 0) > 0.1 { step(annotationClock()) }
    }

    private func takeRequests(refusing why: String?) {
        let names = ((try? FileManager.default.contentsOfDirectory(atPath: annotateDir)) ?? []).sorted()
        for name in names where name.hasSuffix(".json") {
            let path = "\(annotateDir)/\(name)"
            defer { try? FileManager.default.removeItem(atPath: path) }
            // A caller that did not wait, or was ended, reads no receipt
            dropOldReceipts()
            guard let data = FileManager.default.contents(atPath: path), let request = try? JSONDecoder().decode(AnnotateRequest.self, from: data), request.v == 1 else { continue }
            // Switched off it takes the request that takes everything away, and no other
            let isRefused = !isOn() && !AnnotationScript.parse(request.text, isWhole: true).parts.isEmpty
            if let why = why ?? (isRefused ? "off" : nil) {
                write(AnnotateReceipt(id: request.id, state: "ended", why: why))
            } else {
                play(request)
            }
        }
        for name in names where name.hasSuffix(".cancel") {
            try? FileManager.default.removeItem(atPath: "\(annotateDir)/\(name)")
            // What is written stays: only the rest does not come
            for player in players where player.receipt.id == String(name.dropLast(7)) { end(player, why: "cancelled") }
        }
    }

    private func dropOldReceipts() {
        for name in (try? FileManager.default.contentsOfDirectory(atPath: annotateShownDir)) ?? [] {
            let path = "\(annotateShownDir)/\(name)"
            if let written = mtime(path), written.timeIntervalSinceNow < -120 { try? FileManager.default.removeItem(atPath: path) }
        }
    }

    /// The user moved the switch: the words of `dw annotate` and their Guide pointer go at once, and stay away when it is on
    /// again. A Side answer that is out stays. Called by {@link HUD.applySetting}.
    func switched() {
        guard !isOn() else { return }
        for player in players where player.source == .script {
            end(player, why: "off")
            player.out.forEach { $0.view.removeFromSuperview() }
            drop(player)
        }
        players.removeAll { $0.source == .script }
        if players.isEmpty { panel.orderOut(nil) }
        listenToWheel()
    }

    /// Begin a script of `dw annotate`. A script without words takes away what is out.
    func play(_ request: AnnotateRequest) {
        let script = AnnotationScript.parse(request.text, isWhole: true)
        for player in players where player.source == .script { end(player, why: script.parts.isEmpty ? "cancelled" : "replaced"); leave(player) }
        // A Side answer that was read goes with the script's first Annotation; one that is not stays
        guard !script.parts.isEmpty else {
            for player in players where player.isRead { leave(player) }
            write(AnnotateReceipt(id: request.id, state: "done"))
            return
        }
        var shot = request.shot
        shot?.window = request.window
        add(AnnotationPlayer(id: request.id, source: .script, script: script, isWhole: true, window: request.window, shot: shot,
                             demonstration: request.demonstration, zoom: look.zoom))
    }

    // MARK: Side answers

    /// While the user writes a question nothing leaves for their keys.
    var isHeld: () -> Bool = { false }

    /// The first character of a Side answer is drawn: the end of the wait that `dw timing` measures.
    var onFirstWord: (String) -> Void = { _ in }

    /// A Side question was sent: the dot waits for its answer.
    ///
    /// @param point - Where, from the top left of the display.
    /// @param underStop - Stop was on already: it does not end this answer.
    func wait(id: String, at point: CGPoint, underStop: Bool) {
        // What is out of the answer before goes when the first word of this one comes
        for player in players where player.source == .answer { end(player, why: "replaced"); if player.out.isEmpty { leave(player) } }
        let player = AnnotationPlayer(id: id, source: .answer, script: AnnotationScript(), isWhole: false, window: nil, shot: nil, demonstration: nil, zoom: look.zoom)
        player.waitingDot = (point, 0)
        player.isPulsing = true
        player.isUnderStop = underStop
        add(player)
    }

    /// Give a Side answer what has come of it.
    ///
    /// @param attempt - Another copy writes: what the one before wrote is no answer any more.
    /// @param text - All of it so far.
    /// @param isWhole - Nothing more comes.
    /// @param window - The one that the question is about: another may be in front by now.
    func answer(id: String, attempt: Int = 0, text: String, isWhole: Bool, window: Int? = nil, shot: AnnotationShot? = nil) {
        let script = AnnotationScript.parse(text, isWhole: isWhole)
        let player = players.first { $0.source == .answer && $0.receipt.id == id && !$0.isEnded }
        if let player, player.attempt == attempt || player.out.isEmpty {
            // What was looked up or looked at for the attempt before comes to nothing (`find`, `begin`)
            if player.attempt != attempt {
                (player.lookups, player.next, player.isLooking, player.needsScroll, player.goneParts, player.comparesSince) = ([:], 0, false, false, [], nil)
                (player.ahead, player.thingsAhead, player.asksAhead, player.unanswered) = ([:], [:], [], 0)
            }
            player.attempt = attempt
            player.shot = shot ?? player.shot
            player.window = window ?? player.window
            player.script = script
            player.isWhole = isWhole
            // A copy that wrote nothing at all
            if isWhole, script.parts.isEmpty { leave(player) }
            run()
            return
        }
        for other in players where other.source == .answer { end(other, why: "replaced"); leave(other) }
        let next = AnnotationPlayer(id: id, source: .answer, script: script, isWhole: isWhole, window: window, shot: shot, demonstration: nil, zoom: look.zoom)
        next.attempt = attempt
        if let player {
            next.isUnderStop = player.isUnderStop
            next.waitingDot = player.dotAt.map { ($0, 0) }
            next.isPulsing = true
        }
        add(next)
    }

    /// Say something about an answer that has no word yet, beside its dot; nil for nothing.
    func note(_ id: String, _ text: String?) {
        guard let player = players.first(where: { $0.source == .answer && $0.receipt.id == id }), player.waitingDot != nil, player.note.text != text else { return }
        player.note.text = text
        player.notedAt = text == nil ? nil : player.clock
        run()
    }

    /// Say that no answer comes, also where half of one stands: its words leave, so that nobody takes them for the whole.
    ///
    /// @param point - Where the note stands when the dot is nowhere.
    func fail(_ id: String, _ text: String, at point: CGPoint) {
        guard let player = players.first(where: { $0.source == .answer && $0.receipt.id == id && !$0.isEnded }) else { return }
        if player.waitingDot == nil {
            player.waitingDot = (player.dotAt ?? point, player.clock)
            player.isPulsing = false
            for shown in player.out where shown.leavingSince == nil { shown.leavingSince = annotationClock() }
        }
        // Also while its first target is still looked for: half an answer must not come after the note, nor scroll a page
        player.attempt = .min
        player.script = AnnotationScript()
        (player.next, player.lookups, player.dotWay) = (0, [:], nil)
        note(id, text)
    }

    /// Where words stand now, from the top left of the display.
    var written: [CGRect] {
        let now = annotationClock()
        return players.flatMap(\.out).filter { $0.leavingSince == nil && $0.hiddenSince == nil }.map { $0.place(at: now) }
    }

    /// Whether an answer is still on its way or on the screen.
    func isWaiting(for id: String) -> Bool { players.contains { $0.source == .answer && $0.receipt.id == id && !$0.isEnded } }

    /// Take an answer away.
    func dismiss(_ id: String) {
        for player in players where player.source == .answer && player.receipt.id == id { end(player, why: "cancelled"); leave(player) }
        run()
    }

    /// While a copy looks something up, a script goes on once the user has read that it does.
    private func letsOthersGo(_ player: AnnotationPlayer) -> Bool {
        player.out.isEmpty && player.script.parts.isEmpty && player.notedAt.map { player.clock - $0 > 1.5 } == true
    }

    private func add(_ player: AnnotationPlayer) {
        players.append(player)
        root.addSubview(player.pointer)
        root.addSubview(player.note)
        root.layer?.addSublayer(player.dot)
        player.dot.zPosition = 10
        write(player.receipt)
        step(annotationClock())
        run()
    }

    /// Take away what is out: another step of the walkthrough begins.
    ///
    /// @param also - A Side answer goes too, though it was not read yet.
    func clear(also unread: Bool = false) {
        for player in players where player.source == .script || unread || player.isRead { end(player, why: "cancelled"); leave(player) }
        run()
    }

    /// Say that a script comes to no end of its own.
    private func end(_ player: AnnotationPlayer, why: String) {
        guard !player.isEnded else { return }
        player.isEnded = true
        player.waitingDot = nil
        player.note.text = nil
        guard player.receipt.state != "done" else { return }
        player.receipt.state = "ended"
        player.receipt.why = why
        write(player.receipt)
    }

    /// Wipe what a player has out.
    private func leave(_ player: AnnotationPlayer) {
        let now = annotationClock()
        for shown in player.out where shown.leavingSince == nil { shown.leavingSince = now }
        player.isEnded = true
    }

    private func drop(_ player: AnnotationPlayer) {
        player.pointer.removeFromSuperview()
        player.dot.removeFromSuperlayer()
        player.note.removeFromSuperview()
    }

    private func write(_ receipt: AnnotateReceipt) {
        // Nobody waits for a Side answer's: the HUD itself asked for it
        guard !players.contains(where: { $0.source == .answer && $0.receipt.id == receipt.id }) else { return }
        guard let data = try? JSONEncoder().encode(receipt) else { return }
        try? FileManager.default.createDirectory(atPath: annotateShownDir, withIntermediateDirectories: true)
        try? data.write(to: URL(fileURLWithPath: "\(annotateShownDir)/\(receipt.id).json"), options: .atomic)
    }

    // MARK: time

    /// Draw on every refresh of the display until nothing moves.
    private func run() {
        guard link == nil else { return }
        let link = root.displayLink(target: self, selector: #selector(tick))
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    @objc private func tick(_ sender: CADisplayLink) {
        step(annotationClock())
        if players.allSatisfy({ isAtRest($0) }) {
            link?.invalidate()
            link = nil
        }
    }

    private func isAtRest(_ player: AnnotationPlayer) -> Bool {
        let hasMore = !player.isEnded && !(player.isWhole && player.next >= player.script.parts.count)
        let isWritten = player.out.allSatisfy { shown in
            shown.leavingSince == nil && shown.shift == nil && shown.writtenAt.map { player.clock > $0 + AnnotationRule.dotRest + 0.2 } == true && shown.targetFrom == shown.targetTo
        }
        return !hasMore && isWritten
    }

    /// Bring everything to one moment. Called on every refresh of the display, by the HUD's timer while nothing moves, and by
    /// the acting check with its own clock.
    func step(_ now: TimeInterval) {
        let passed = max(now - (last ?? now), 0)
        last = now
        guard !players.isEmpty else {
            if panel.isVisible { panel.orderOut(nil) }
            inputBefore = nil
            listenToWheel()
            return
        }
        // It goes along to the Space in sight: whether an Annotation is seen there is decided by its target's window
        if !panel.isVisible || (!panel.isOnActiveSpace && players.contains { $0.out.contains { $0.hiddenSince == nil } }) { showPanel() }
        // A Side answer has the word until it was read
        let isHeld = players.contains { $0.source == .answer && !$0.isEnded && !$0.isRead && !letsOthersGo($0) }
        for player in players {
            let waits = player.source == .script && isHeld
            if !waits { player.clock += passed }
            if player.receipt.state == "writing" || player.receipt.state == "waiting", player.receipt.state != (waits ? "waiting" : "writing") {
                player.receipt.state = waits ? "waiting" : "writing"
                write(player.receipt)
            }
            if waits { lookLater(player) } else { advance(player, now) }
        }
        for player in players {
            for shown in player.out { lookAgain(shown, of: player, now) }
            draw(player, now)
        }
        listenToWheel()
        leaveOnInput()
        // Read to its end and wiped, or gone with its last target
        let isOver = { (player: AnnotationPlayer) in player.out.isEmpty && (player.isEnded || player.receipt.state == "done") }
        players.filter(isOver).forEach(drop)
        players.removeAll(where: isOver)
        if players.isEmpty { panel.orderOut(nil); listenToWheel() }
    }

    private func showPanel() {
        guard let screen = NSScreen.main else { return }
        panel.setFrame(screen.frame, display: false)
        panel.orderFrontOnActiveSpace()
    }

    // MARK: playing

    /// While a Side answer is read a window can move: a place in a picture that was checked before it is checked again after it.
    private func lookLater(_ player: AnnotationPlayer) {
        guard player.next < player.script.parts.count, case .pixel = player.script.parts[player.next].target,
              case .found = player.lookups[player.next] else { return }
        player.lookups[player.next] = nil
    }

    private func advance(_ player: AnnotationPlayer, _ now: TimeInterval) {
        if let shown = player.current { write(shown, of: player, now) }
        guard !player.isEnded else { return }
        let parts = player.script.parts
        lookAhead(player)
        guard player.next < parts.count else {
            if player.isRead, player.receipt.state != "done" {
                player.receipt.state = "done"
                write(player.receipt)
            }
            return
        }
        // The one before is still being written: its end, and so the next one's begin, is not known yet
        let isFree = player.current.map { $0.writtenAt != nil } ?? true
        switch player.lookups[player.next] {
        case nil:
            find(player, player.next)
        case .looking(let since):
            // A place in a picture waits for the second one ({@link AnnotationShot.now})
            if case .pixel(let pixel) = player.script.parts[player.next].target, player.shot?.canBeChecked == true { compare(player, player.next, pixel) }
            // A name that takes longer than a tenth of a second: the dot is out meanwhile
            if isFree, player.waitingDot == nil, player.clock - since > 0.08, player.clock >= player.due - AnnotationRule.birth {
                let area = area()
                player.waitingDot = (CGPoint(x: area.midX, y: area.minY + area.height * 5 / 6), player.clock)
            }
        case .missing(let why, let near):
            guard isFree else { return }
            // The words of an answer are read also when nobody can say where their place is
            if player.source == .answer {
                if why == .gone { player.goneParts.insert(player.next) }
                player.lookups[player.next] = .found(.none, nil)
            } else { miss(player, why.rawValue, near) }
        case .found(let hold, let target):
            guard isFree else { return }
            // The first block of a script keeps off the names that come later: they are looked up as it begins. The words of an
            // answer are waited for, and take what is known
            if player.source == .script, player.next == 0, player.unanswered > 0, player.clock < Self.longestWait { return }
            begin(player, hold, target, now)
        }
    }

    /// Find out where the parts after the next one have their targets, so that no block stands on the name that another one
    /// explains (issue 378). Each is asked for once, and the names of one look in one search: it reads a whole window (issue 394).
    private func lookAhead(_ player: AnnotationPlayer) {
        let attempt = player.attempt, world = world
        var named: [(index: Int, wanted: ScreenTargets.Wanted)] = []
        func found(_ index: Int, _ place: CGRect?, _ thing: ScreenTarget? = nil) {
            guard player.attempt == attempt else { return }
            player.unanswered -= 1
            (player.ahead[index], player.thingsAhead[index]) = (place, thing)
            run()
        }
        for index in player.script.parts.indices.dropFirst(player.next + 1) where player.asksAhead.insert(index).inserted {
            player.unanswered += 1
            switch player.script.parts[index].target {
            case nil: found(index, nil)
            case .rectangle(let place): found(index, place)
            case .pixel(let pixel): found(index, place(of: pixel, in: player.shot)?.frame)
            case .block(let page, let block): showBlock(page, block, false) { found(index, $0.place) }
            case .listed(let ref):
                let find = world.list(player.receipt.id)
                others.async {
                    let result = find(ref)
                    var place: CGRect?, thing: ScreenTarget?
                    if case .menu(let title) = result { place = title }
                    if case .element(let element) = result { (place, thing) = (world.look(element).result.place, element) }
                    DispatchQueue.main.async { found(index, place, thing) }
                }
            case .named(let name, let nth): named.append((index, .init(name: name, nth: nth)))
            }
        }
        guard !named.isEmpty else { return }
        let window = player.window
        others.async { [named] in
            world.find(named.map(\.wanted), window) { position, result in
                let thing = try? result.get(), place = thing.flatMap { world.look($0).result.place }
                DispatchQueue.main.async { found(named[position].index, place, thing) }
            }
        }
    }

    /// Look again where the parts to come have their targets, right before the next one is looked at: a page may have scrolled.
    private func lookAheadAgain(_ player: AnnotationPlayer) {
        let world = world, attempt = player.attempt, things = player.thingsAhead.filter { $0.key > player.next }
        for index in player.asksAhead where index > player.next {
            guard player.script.parts.indices.contains(index), case .block(let page, let block) = player.script.parts[index].target else { continue }
            showBlock(page, block, false) { if player.attempt == attempt { player.ahead[index] = $0.place } }
        }
        guard !things.isEmpty else { return }
        work.async {
            let places = things.mapValues { world.look($0).result.place }
            DispatchQueue.main.async {
                guard player.attempt == attempt else { return }
                for (index, place) in places { player.ahead[index] = place }
            }
        }
    }

    /// Say that the part to begin next is not shown, and go on to the one after it.
    private func miss(_ player: AnnotationPlayer, _ why: String, _ near: [String]) {
        report(player.script.parts[player.next], of: player, why, near)
        player.lookups[player.next] = nil
        player.next += 1
        player.waitingDot = nil
    }

    private func report(_ part: AnnotationScript.Part, of player: AnnotationPlayer, _ why: String, _ near: [String] = []) {
        player.receipt.missing.append(.init(line: part.line, why: why, near: near))
        write(player.receipt)
    }

    /// Take an Annotation away. Words that were not written yet are said to be missing, and the next ones need not wait.
    private func leave(_ shown: ShownAnnotation, of player: AnnotationPlayer, _ now: TimeInterval) {
        shown.leavingSince = now
        if shown.writtenAt == nil {
            shown.writtenAt = player.clock
            if !player.isEnded { report(shown.part, of: player, "gone") }
            player.due = player.clock
        } else if player.current == nil {
            player.due = min(player.due, player.clock)
        }
        run()
    }

    /// Look up the target of a part, off the main thread. It is looked up while the one before is read.
    private func find(_ player: AnnotationPlayer, _ index: Int) {
        let part = player.script.parts[index]
        guard let target = part.target else {
            // Words without a place; a target line that nobody can read is named in the receipt
            player.lookups[index] = part.line.isEmpty ? .found(.none, nil) : .missing(.notFound, near: [])
            return
        }
        player.lookups[index] = .looking(since: player.clock)
        let attempt = player.attempt
        func found(_ result: AnnotationPlayer.Lookup) {
            guard player.attempt == attempt else { return }
            player.lookups[index] = result
            run()
        }
        switch target {
        case .listed(let ref):
            let find = world.list(player.receipt.id)
            work.async {
                let result = find(ref)
                DispatchQueue.main.async {
                    switch result {
                    case .element(let target): found(.found(.app(target), target.frame))
                    case .menu(let title): found(.found(.place(title, at: CGPoint(x: title.midX, y: title.midY)), title))
                    case .gone: found(.missing(.gone, near: []))
                    case .unknown: found(.missing(.notFound, near: []))
                    }
                }
            }
        case .rectangle(let place):
            // At once: what lies there is named while the pointer is on its way
            found(.found(.place(place, at: CGPoint(x: place.midX, y: place.midY)), place))
        case .pixel(let pixel):
            guard let place = place(of: pixel, in: player.shot) else { found(.missing(.notFound, near: [])); return }
            // The picture of a question is compared with a new one first, and the window of `dw annotate --shot` has to be there still
            if player.shot?.canBeChecked != true { found(.found(.place(place.frame, at: place.point), place.frame)) } else { compare(player, index, pixel) }
        case .named(let name, let nth):
            let window = player.window, world = world
            work.async {
                world.find([.init(name: name, nth: nth)], window) { _, result in
                    DispatchQueue.main.async {
                        switch result {
                        case .success(let target): found(.found(.app(target), target.frame))
                        case .failure(let missing): found(.missing(missing.miss, near: missing.near))
                        }
                    }
                }
            }
        case .block(let page, let block):
            // Whether it is there shows when its page is: that may be another one than the page the reader sees now
            found(.found(.page(page, block: block), nil))
        }
    }

    /// A pixel of a picture on the display. The pointer rests 3 pt inside the lower edge: on the pixel itself.
    private func place(of pixel: CGPoint, in shot: AnnotationShot?) -> (frame: CGRect, point: CGPoint)? {
        shot?.point(pixel).map { (CGRect(x: $0.x - 12, y: $0.y - 21, width: 24, height: 24), $0) }
    }

    /// Compare what the copy saw around a pixel with what is there now. Nobody is sent to a line of a terminal that has scrolled
    /// away, nor to a window that went: each place is compared as its turn comes, with a picture of that moment.
    private func compare(_ player: AnnotationPlayer, _ index: Int, _ pixel: CGPoint) {
        guard let shot = player.shot, let place = place(of: pixel, in: shot), !player.isComparing else { return }
        // Its turn comes when the words before were read
        guard player.clock >= player.due - AnnotationRule.birth - 0.45 || player.current == nil else { return }
        guard shot.file != nil else { return check(player, index, place) { $0.isThere(shot, place.point) } }
        if player.comparesSince?.index != index { (player.comparesSince, player.hasAsked) = ((index, Date()), false) }
        guard let began = player.comparesSince?.at else { return }
        guard let taken = world.takenAt(shot), taken > began.addingTimeInterval(-0.7) else {
            // The Bridge takes one by itself as the copy writes its first place
            let waits = Date().timeIntervalSince(began)
            if !player.hasAsked, index > 0 || waits > 0.35 {
                player.hasAsked = true
                world.takeAgain(player.receipt.id)
            }
            // It never came: the words are read without the pointer
            if waits > 1.2 { player.lookups[index] = .missing(.notFound, near: []) }
            return
        }
        check(player, index, place) { $0.isThere(shot, place.point) && ($0.change(shot, pixel).map { $0 <= ScreenElementsRule.mostChange } == true) }
    }

    /// Ask off the main thread whether a place in a picture still shows the same, and look up its part with the answer.
    private func check(_ player: AnnotationPlayer, _ index: Int, _ place: (frame: CGRect, point: CGPoint), _ holds: @escaping (AnnotationWorld) -> Bool) {
        player.isComparing = true
        let world = world, attempt = player.attempt
        looks.async {
            let isSame = holds(world)
            DispatchQueue.main.async {
                player.isComparing = false
                guard player.attempt == attempt, player.next <= index else { return }
                player.lookups[index] = isSame ? .found(.place(place.frame, at: place.point), place.frame) : .missing(.gone, near: [])
                self.run()
            }
        }
    }

    /// Look where the next target is now, shortly before its words are due, and scroll it into view once the words before
    /// were read: the page they stand on moves too.
    private func begin(_ player: AnnotationPlayer, _ hold: AnnotationHold, _ target: CGRect?, _ now: TimeInterval) {
        guard !player.isLooking else { return }
        let lead = player.needsScroll ? 0 : AnnotationRule.birth + 0.15
        guard player.clock >= player.due - lead || player.current == nil else { return }
        let part = player.script.parts[player.next], index = player.next, scrolls = player.needsScroll
        let attempt = player.attempt
        lookAheadAgain(player)
        let take: (AnnotationHold, AnnotationLookResult) -> Void = { [weak self, weak player] hold, result in
            guard let self, let player, player.attempt == attempt else { return }
            player.isLooking = false
            // A page that is not in sight is turned to, as one is scrolled
            var isPage = false
            if case .page = hold { isPage = true }
            if !scrolls, result == .outOfView || (isPage && !result.isInSight) { player.needsScroll = true; self.run(); return }
            player.needsScroll = false
            self.start(player, index, part, hold, result, followsScroll: scrolls)
        }
        // The pointer and the dot set off with the scroll, to where the target will stand
        let setOff: (CGRect) -> Void = { [weak self, weak player] place in
            guard let self, let player, player.next == index, player.attempt == attempt else { return }
            player.needsScroll = false
            self.start(player, index, part, hold, .at(place), looksAfter: Self.scrollSettles, followsScroll: true)
        }
        switch hold {
        case .app(let thing):
            player.isLooking = true
            // The user has just asked to see it. In a Demonstration the agent's next action has to find its target
            let isAnswer = player.source == .answer, mayScroll = scrolls && (isAnswer ? !isDemonstrating() : isCurrent(player.demonstration)), world = world
            work.async {
                var result = world.look(thing).result
                // Stop, another question or a Demonstration may have come while the app answered, or comes while its page moves
                let may: () -> Bool = { DispatchQueue.main.sync { [weak self, weak player] in
                    guard let self, let player, !player.isEnded, player.attempt == attempt else { return false }
                    return isAnswer ? !self.isDemonstrating() : self.isCurrent(player.demonstration)
                } }
                let mayStill = mayScroll && result == .outOfView && may()
                if scrolls, isAnswer, !mayStill, result == .outOfView, let edge = world.edge(thing) {
                    DispatchQueue.main.async { take(.place(edge, at: CGPoint(x: edge.midX, y: edge.midY)), .at(edge)) }
                    return
                }
                if mayStill, let place = world.scroll(thing, may, { place in DispatchQueue.main.async { setOff(place) } }) { result = .at(place) }
                DispatchQueue.main.async { take(hold, result) }
            }
        case .page(let page, let block):
            player.isLooking = true
            showBlock(page, block, scrolls) { result in
                // The page glides for a quarter of a second, and says beforehand where the block will stand
                if scrolls, case .at(let place) = result { player.isLooking = false; setOff(place) } else { take(hold, result) }
            }
        case .place, .none:
            start(player, index, part, hold, .at(target ?? .null))
        }
    }

    private func isCurrent(_ demonstration: String?) -> Bool {
        guard let demonstration, !demonstration.isEmpty,
              let current = try? String(contentsOfFile: demonstrationPath, encoding: .utf8) else { return false }
        return current.trimmingCharacters(in: .newlines) == demonstration.trimmingCharacters(in: .newlines)
    }

    private func start(_ player: AnnotationPlayer, _ index: Int, _ part: AnnotationScript.Part, _ hold: AnnotationHold, _ result: AnnotationLookResult,
                       looksAfter pause: Double = 0, followsScroll: Bool = false) {
        guard !player.isEnded, player.next == index, player.lookups[index] != nil else { return }
        let now = annotationClock()
        var target: CGRect?
        switch result {
        case .at(let place): target = place.isNull ? nil : place
        case _ where !result.isInSight && player.source == .answer:
            if case .listed = part.target, result == .gone { player.goneParts.insert(index) }
            return start(player, index, part, .none, .at(.null))
        case .outOfView: miss(player, "outOfView", []); return
        case .covered: miss(player, "covered", []); return
        case .gone: miss(player, "notFound", []); return
        }
        let area = area()
        // A title in the menu bar lies above the usable part of the display: the pointer goes there, and the words stand below it
        let isMenu = if case .listed(let ref) = part.target { ref.hasPrefix("m") } else { false }
        // The words of an answer are read also where the pointer cannot go
        if let target, player.source == .answer {
            var isHidden = !area.intersects(target) && !isMenu
            if case .app = hold { isHidden = isHidden || isUnderHUD(target) }
            if isHidden { return start(player, index, part, .none, .at(.null)) }
        }
        // Words about a thing in an app say nothing about what the HUD shows over it. A rectangle may well mean the HUD
        if case .app = hold, let target, isUnderHUD(target) { miss(player, "covered", []); return }
        if let target, !area.intersects(target), !isMenu { miss(player, "outOfView", []); return }
        // Words without a place stand at the dot, or in the lower third
        let anchor = target ?? player.dotAt.map { CGRect(x: $0.x - 8, y: $0.y - 8, width: 16, height: 16) }
            ?? CGRect(x: area.midX, y: area.minY + area.height * 5 / 6, width: 1, height: 1)
        var around: [CGRect] = []
        if case .app(let thing) = hold, let target {
            // They stand where they were found: a target that was scrolled since took them along
            around = thing.around.map { $0.offsetBy(dx: target.minX - thing.frame.minX, dy: target.minY - thing.frame.minY) }
        }
        let isPartWhole = player.isWhole || index < player.script.parts.count - 1
        // What the page took along with this scroll is somewhere else by now, and is looked at again before the next one
        if followsScroll { for (index, part) in player.script.parts.enumerated() where player.thingsAhead[index] != nil || part.isBlock { player.ahead[index] = nil } }
        guard let (place, columns, inTheWay) = room(for: player.words(index, isWhole: isPartWhole), isWhole: isPartWhole, beside: anchor, hasTarget: target != nil,
                                                    of: player, around: around) else {
            miss(player, "noPlace", [])
            return
        }
        let view = AnnotationView(look: look, bounds: root.bounds)
        let dotEnd = CGPoint(x: place.minX + (AnnotationLook.inset + AnnotationLook.dotBehind) * look.zoom, y: place.minY + AnnotationLook.height / 2 * look.zoom)
        // A dot that is out flies; with none out, one is born there
        let from = player.dotAt, way = from.map { hypot(dotEnd.x - $0.x, dotEnd.y - $0.y) }
        // Words that begin at the dot itself have no way to wait for
        let flight = way.map { $0 < 1 ? AnnotationRule.unfolding : AnnotationRule.flightTime($0, isAwaited: player.source == .answer && index == 0) } ?? AnnotationRule.birth
        let begins = max(player.clock, player.due - flight)
        let shown = ShownAnnotation(index: index, part: part, view: view, hold: hold, wordsBegin: begins + flight)
        if case .app(let thing) = hold { shown.page = thing.page }
        shown.targetFrom = target
        shown.targetTo = target
        shown.lookedAt = now + pause
        // Where it stands is where the HUD's own turns of the wheel end, or ended
        if followsScroll { shown.ownScrollEnds = now + pause }
        shown.columns = columns
        shown.reserved = place.size
        shown.offset = CGPoint(x: place.minX - (target?.minX ?? 0), y: place.minY - (target?.minY ?? 0))
        player.dotWay = (from ?? dotEnd, begins, flight)
        if from == nil { player.waitingDot = nil }
        if let target {
            let rest = AnnotationRule.rest(on: target), start = player.pointerAt ?? world.mouse()
            player.pointerWay = (start, begins, AnnotationRule.travelTime(hypot(rest.x - start.x, rest.y - start.y)))
        }
        root.addSubview(view, positioned: .below, relativeTo: player.pointer)
        player.out.append(shown)
        // A Side answer that was read makes room for the script's next one, and at most three of one script stay
        // An answer takes the place of the one before, read or not: its question was the newer one
        for other in players where other !== player && (other.isRead || player.source == .answer && other.source == .answer) { leave(other) }
        let staying = player.out.filter { $0.leavingSince == nil }
        for old in staying.dropLast(AnnotationRule.mostOut) + inTheWay { old.leavingSince = now }
        player.waitingDot = nil
        player.note.text = nil
        player.lookups[index] = nil
        player.next += 1
        player.due = .infinity
        player.receipt.drawn += 1
        write(player.receipt)
        name(shown)
    }

    /// Find out what lies at a rectangle or a pixel, so that the Annotation goes when that does.
    private func name(_ shown: ShownAnnotation) {
        // On a surface of the HUD it stays until something takes it away: accessibility would name the app behind it
        guard case .place(let place, let point) = shown.hold, world.own(point) == nil else { return }
        let world = world
        looks.async {
            guard let thing = world.at(place, point) else { return }
            DispatchQueue.main.async {
                guard case .place = shown.hold else { return }
                shown.hold = .app(thing)
                shown.page = thing.page
            }
        }
    }

    /// Whether a window of the HUD lies over the place where the pointer rests on a target.
    private func isUnderHUD(_ target: CGRect) -> Bool { world.own(AnnotationRule.rest(on: target)) != nil }

    /// A place for words beside a target, and the width they are broken at.
    ///
    /// @param target - What they stand beside; without a target of their own, where the dot is.
    /// @param around - Texts and buttons near the target, which stay in view where there is a place that leaves them free.
    /// @returns Also the Annotations of this script that stand there, on the target or on the line to it: they were read, and
    ///   make room.
    private func room(for words: [String], isWhole: Bool, beside target: CGRect, hasTarget: Bool, of player: AnnotationPlayer, around: [CGRect])
        -> (place: CGRect, columns: Double, inTheWay: [ShownAnnotation])? {
        let options: [(columns: Double, size: CGSize)]
        if isWhole {
            options = AnnotationRule.columns.map { columns in
                let rows = AnnotationRule.wrapped(words, at: columns)
                return (columns, rows.count > AnnotationRule.mostLines && columns < AnnotationRule.columns[0] ? CGSize(width: CGFloat.infinity, height: 0) : look.size(of: rows))
            }
        } else {
            // The most the format allows for: what comes grows inside it
            options = [(24, 3), (16, 5), (12, 6)].map { (Double($0.0), look.size(columns: Double($0.0), lines: $0.1)) }
        }
        let mouse = world.mouse(), now = annotationClock()
        let covers = surfaces()
        var others = [CGRect(x: mouse.x - 12, y: mouse.y - 12, width: 24, height: 24)]
        for other in players where other !== player {
            others += other.out.filter { $0.leavingSince == nil && $0.hiddenSince == nil }.map { $0.place(at: now) }
            if let at = other.pointerAt { others.append(CGRect(x: at.x - 4, y: at.y - 4, width: 24, height: 24)) }
        }
        // The pointer will rest on this target
        let rest = AnnotationRule.rest(on: target)
        others.append(CGRect(x: rest.x - 3, y: rest.y - 3, width: 17, height: 18))
        let fixed = covers + others
        let own = player.out.filter { $0.leavingSince == nil && $0.hiddenSince == nil }
        // A second text about the same thing takes the corner of the first: the eye need not look for it
        let last = own.last { $0.targetTo == target }
        let sizes = options.map(\.size), area = area(), page = page()
        func place(_ taken: [CGRect]) -> AnnotationPlace? { AnnotationRule.place(sizes: sizes, target: target, area: area, taken: taken, texts: around, last: last?.place(at: now)) }
        // The other Annotations of this script: those that stand, and those that come later
        let standing = own.filter { $0 !== last }
        let crowd = AnnotationCrowd(
            targets: (standing.compactMap { $0.target(at: now) } + player.ahead.filter { $0.key > player.next }.map(\.value)).filter { $0 != target },
            blocks: hasTarget ? standing.map { $0.place(at: now) } : [],
            lines: standing.compactMap { one in one.target(at: now).flatMap { AnnotationRule.line(from: one.place(at: now), to: $0) } })
        let isInPage = page?.contains(CGPoint(x: target.midX, y: target.midY)) == true
        let free = fixed + standing.map { $0.place(at: now) }
        // Words without a target unfold around the dot when there is room. Where words of this answer stand already, the next
        // ones find a place beside them
        if !hasTarget, let dot = player.dotAt, own.isEmpty {
            for option in options where option.size.width.isFinite {
                let frame = CGRect(origin: CGPoint(x: dot.x - (AnnotationLook.inset + AnnotationLook.dotBehind) * look.zoom, y: dot.y - AnnotationLook.height / 2 * look.zoom), size: option.size)
                // Not beside the pointer's rest: no pointer goes to words without a target. On the surface that the user asked
                // about, as over the Mirror, they stand where the field stood
                if area.contains(frame), !covers.contains(where: { $0.intersects(frame) && !$0.contains(dot) }) { return (frame, option.columns, []) }
            }
        }
        // Off the Explainer where that is possible. In a row of buttons the words of the ones before are what stands in the way
        // An answer is always shown: over a surface of the HUD it can be read, and nowhere it cannot
        let takens = (page.map { isInPage ? [] : [free + [$0]] } ?? []) + [free]
        guard let found = AnnotationRule.place(sizes: sizes, target: target, area: area, takens: takens, texts: around, last: last?.place(at: now), crowd: crowd)
                ?? place(fixed) ?? (player.source == .answer ? place(others) ?? place([]) : nil) else { return nil }
        let inTheWay = own.filter { one in
            let block = one.place(at: now)
            return block.intersects(found.frame) || hasTarget && one !== last && AnnotationRule.isInTheWay(block, of: target, wordsAt: found.frame)
        }
        return (found.frame, options[found.size].columns, inTheWay)
    }

    /// Bring the words of the current Annotation as far as the clock is.
    private func write(_ shown: ShownAnnotation, of player: AnnotationPlayer, _ now: TimeInterval) {
        guard shown.writtenAt == nil, player.clock >= shown.wordsBegin, shown.index < player.script.parts.count else { return }
        let isWhole = player.isWhole || shown.index < player.script.parts.count - 1 || player.isEnded
        let words = player.words(shown.index, isWhole: isWhole)
        let rows = AnnotationRule.wrapped(AnnotationRule.ready(words, isWhole: isWhole), at: shown.columns)
        if rows != shown.rows { grow(shown, to: rows, of: player, now) }
        // By the clock, not by the frame: a slow frame shows more characters, and text that is late is waited for
        shown.progress = min(shown.progress + (player.clock - (shown.steppedAt ?? shown.wordsBegin)) * WritingRule.pace, Double(shown.total))
        shown.steppedAt = player.clock
        if shown.progress >= 1, player.source == .answer { onFirstWord(player.receipt.id) }
        guard isWhole, shown.progress >= Double(shown.total) else { return }
        shown.writtenAt = player.clock
        // Words that nobody could see were not shown
        if shown.hiddenSince == nil { player.receipt.written += 1 } else if !player.isEnded { report(shown.part, of: player, "covered") }
        player.due = shown.wordsBegin + AnnotationRule.nextWords(after: player.script.parts[shown.index].text)
        // Words that came slowly are read from their end
        player.due = max(player.due, player.clock + 0.55)
    }

    /// Take rows that have come. When they outgrow their room, the block goes on downward, else it moves once.
    private func grow(_ shown: ShownAnnotation, to rows: [String], of player: AnnotationPlayer, _ now: TimeInterval) {
        shown.rows = rows
        shown.view.set(rows: rows)
        let needed = shown.view.look.size(of: rows)
        guard needed.height > shown.reserved.height + 0.5 || needed.width > shown.reserved.width + 0.5 else { return }
        var place = shown.place(at: now)
        place.size = CGSize(width: max(needed.width, place.width), height: max(needed.height, place.height))
        let target = shown.target(at: now), area = area()
        let others = surfaces() + players.flatMap(\.out).filter { $0 !== shown && $0.leavingSince == nil }.map { $0.place(at: now) }
        let fits = area.contains(place) && !others.contains { $0.intersects(place) }
            && target.map { !AnnotationRule.core(of: $0).insetBy(dx: -AnnotationRule.clearance, dy: -AnnotationRule.clearance).intersects(place) } != false
        let before = shown.place(at: now).origin
        shown.reserved = place.size
        guard !fits else { return }
        guard let target else { keepOnDisplay(shown, place, from: before, now); return }
        func find(_ taken: [CGRect]) -> AnnotationPlace? { AnnotationRule.place(sizes: [place.size], target: target, area: area, taken: taken) }
        // Over another surface it can still be read, and where nothing is free over its own target; off the display it cannot
        guard let other = find(others) ?? find([]) else { keepOnDisplay(shown, place, from: before, now); return }
        shown.offset = CGPoint(x: other.frame.minX - target.minX, y: other.frame.minY - target.minY)
        shown.shift = (CGPoint(x: other.frame.minX - before.x, y: other.frame.minY - before.y), now)
    }

    /// Words without a target stand where the question was asked, which may be at the display's lower edge: they move up, or to the
    /// left, as far as their last line needs. So do words that have no place beside their target any more.
    private func keepOnDisplay(_ shown: ShownAnnotation, _ place: CGRect, from before: CGPoint, _ now: TimeInterval) {
        let area = area(), corner = shown.target(at: now)?.origin ?? .zero
        let origin = CGPoint(x: max(min(place.minX, area.maxX - place.width), area.minX), y: max(min(place.minY, area.maxY - place.height), area.minY))
        guard origin != place.origin else { return }
        shown.offset = CGPoint(x: origin.x - corner.x, y: origin.y - corner.y)
        shown.shift = (CGPoint(x: origin.x - before.x, y: origin.y - before.y), now)
    }

    // MARK: going along

    /// Look at a target again: the Annotation goes along with it, waits out of sight, or leaves.
    private func lookAgain(_ shown: ShownAnnotation, of player: AnnotationPlayer, _ now: TimeInterval) {
        guard shown.leavingSince == nil, !shown.isLooking, now - shown.lookedAt >= Self.lookEvery else { return }
        if let since = shown.hiddenSince, now - since > AnnotationRule.patience { leave(shown, of: player, now); return }
        let take: (AnnotationLookResult, CGRect?) -> Void = { [weak self, weak shown, weak player] result, page in
            guard let self, let shown, let player, shown.leavingSince == nil else { return }
            shown.isLooking = false
            let now = annotationClock()
            let before = shown.target(at: now)
            shown.lookedAt = now
            shown.page = page
            var result = result
            if case .app = shown.hold, case .at(let place) = result, self.isUnderHUD(place) { result = .covered }
            switch result {
            case .at(let told):
                let place = self.place(shown, told: told, now)
                // Scrolled out, and the browser has not said so yet
                if let page = shown.page, !page.contains(CGPoint(x: page.midX, y: place.midY)) {
                    if shown.hiddenSince == nil { shown.hiddenSince = now; self.run() }
                    return
                }
                let isBack = shown.hiddenSince != nil
                shown.hiddenSince = nil
                shown.targetFrom = isBack ? place : before
                shown.targetTo = place
                if isBack || shown.targetFrom != shown.targetTo { self.keepInArea(shown, now); self.run() }
            case .covered:
                if shown.hiddenSince == nil { shown.hiddenSince = now; self.run() }
            case .outOfView, .gone:
                // Its words are no use without it: the next ones come
                self.leave(shown, of: player, now)
            }
        }
        switch shown.hold {
        case .none, .place: shown.lookedAt = now
        case .app(let thing):
            shown.isLooking = true
            let world = world
            looks.async { let looked = world.look(thing); DispatchQueue.main.async { take(looked.result, looked.page) } }
        case .page(let page, let block):
            shown.isLooking = true
            showBlock(page, block, false) { take($0, nil) }
        }
    }

    // MARK: scrolling by the user

    /// How long a browser may take to say where things are after a scroll, and how old its word is when it comes (measured in
    /// Chrome on 2026-12-27: every 0.5 s while the page scrolls, 0.15 s old).
    private static let pageSilence = 0.6, pageDelay = 0.15

    /// Hear the user scroll while an Annotation stands on a web page.
    private func listenToWheel() {
        let isWanted = players.contains { $0.out.contains { $0.page != nil && $0.leavingSince == nil } }
        if isWanted, wheelMonitor == nil {
            wheelMonitor = NSEvent.addGlobalMonitorForEvents(matching: .scrollWheel) { [weak self] event in
                // A wheel with steps says lines: how far a browser goes for one is its own business
                guard event.hasPreciseScrollingDeltas, let place = event.cgEvent?.location else { return }
                let isOwn = event.cgEvent?.getIntegerValueField(.eventSourceUserData) == ScreenTargets.ownWheel
                self?.scrolled(by: CGPoint(x: event.scrollingDeltaX, y: event.scrollingDeltaY), at: place, isOwn: isOwn)
            }
        } else if !isWanted, let monitor = wheelMonitor {
            NSEvent.removeMonitor(monitor)
            wheelMonitor = nil
            wheels = []
        }
    }

    /// The user scrolled: what stands on that page goes along at once.
    ///
    /// Why it exists: a browser gives new places only every half second while its page scrolls, and words that hang behind
    /// for that long point at another line.
    ///
    /// @param place - The pointer, in points from the top left of the display.
    /// @param isOwn - The HUD turned the wheel, to bring a target into view: what set off to that target stands where it will be.
    func scrolled(by way: CGPoint, at place: CGPoint, isOwn: Bool = false) {
        let now = annotationClock()
        wheels.append((now, way, place, isOwn))
        wheels.removeAll { now - $0.at > 2 }
        for shown in players.flatMap(\.out) where shown.page?.contains(place) == true && !(isOwn && now <= shown.ownScrollEnds) {
            shown.targetFrom = shown.targetFrom?.offsetBy(dx: way.x, dy: way.y)
            shown.targetTo = shown.targetTo?.offsetBy(dx: way.x, dy: way.y)
        }
        run()
    }

    /// Where a target on a web page is: the browser's word, and what the user scrolled since that word was true. Other apps
    /// say it at once.
    private func place(_ shown: ShownAnnotation, told: CGRect, _ now: TimeInterval) -> CGRect {
        guard let page = shown.page else { return told }
        if shown.told?.place != told { shown.told = (told, shown.told == nil ? now - 2 : now - Self.pageDelay) }
        // At the end of a page the wheel turns and nothing moves: what is older than the browser's silence did not happen
        let since = max(shown.told?.since ?? now, now - Self.pageSilence)
        return wheels.filter { $0.at > since && page.contains($0.place) && !($0.isOwn && $0.at <= shown.ownScrollEnds) }.reduce(told) { $0.offsetBy(dx: $1.by.x, dy: $1.by.y) }
    }

    /// A target that moved may take its block out of the usable area or over a surface of the HUD: it gets a new place then.
    private func keepInArea(_ shown: ShownAnnotation, _ now: TimeInterval) {
        guard let target = shown.targetTo else { return }
        let area = area()
        let place = CGRect(x: target.minX + shown.offset.x, y: target.minY + shown.offset.y, width: shown.reserved.width, height: shown.reserved.height)
        let isInside = area.contains(place)
        guard shown.shift == nil, !isInside || surfaces().contains(where: { $0.intersects(place) }) else { return }
        func find(_ taken: [CGRect]) -> AnnotationPlace? { AnnotationRule.place(sizes: [shown.reserved], target: target, area: area, taken: taken) }
        // Over the Mirror it can still be read, off the display it cannot
        guard let other = find(surfaces()) ?? (isInside ? nil : find([])) else { return }
        shown.offset = CGPoint(x: other.frame.minX - target.minX, y: other.frame.minY - target.minY)
        shown.shift = (CGPoint(x: other.frame.minX - place.minX, y: other.frame.minY - place.minY), now)
    }

    /// The user went on in the app: what was read there is over.
    private func leaveOnInput() {
        // A click or a key, never a scroll: who scrolls is still reading
        guard !isHeld(), players.contains(where: \.isRead) else { inputBefore = nil; return }
        let input = world.input()
        defer { inputBefore = (input.keys, input.clicks) }
        guard let before = inputBefore, before != (input.keys, input.clicks) else { return }
        // The HUD's panels take a click without coming to the front: the app in front says nothing about it
        let own = before.clicks == input.clicks ? nil : world.own(world.mouse()), now = annotationClock()
        for player in players where player.isRead {
            for shown in player.out where shown.leavingSince == nil {
                let isMeant = switch shown.hold {
                case .app(let thing): own == nil && thing.pid == input.front
                case .page: own.map(isPage) == true
                // The words of an answer without a target may stand on a Dialog: the click there is the user going on
                case .place, .none: own == nil || player.source == .answer
                }
                if isMeant { leave(shown, of: player, now) }
            }
            if player.current == nil { player.isEnded = true }
        }
    }

    // MARK: drawing

    private func draw(_ player: AnnotationPlayer, _ now: TimeInterval) {
        for shown in player.out { draw(shown, of: player, now) }
        player.out.removeAll { $0.view.superview == nil }
        drawPointer(player, now)
        drawDot(player, now)
    }

    private func draw(_ shown: ShownAnnotation, of player: AnnotationPlayer, _ now: TimeInterval) {
        if let shift = shown.shift, now - shift.since >= 0.25 { shown.shift = nil }
        shown.view.isHidden = shown.hiddenSince != nil
        let place = shown.place(at: now), counts = shown.counts
        var dot: CGFloat = 1
        if let written = shown.writtenAt { dot = 1 - CGFloat(min(max((player.clock - written - AnnotationRule.dotRest) / AnnotationRule.dotShrink, 0), 1)) }
        let row = counts.lastIndex { $0 > 0 } ?? 0
        var lines = CGFloat(row + 1)
        if row + 1 < shown.rows.count {
            // High enough when the next row's first character comes: it grows over the seven before it
            let left = Double(shown.rows[0...row].reduce(0) { $0 + $1.count }) - shown.progress
            lines += CGFloat(AnnotationRule.smooth(1 - left / 7))
        }
        let size = shown.view.size(counts: counts, dot: dot, lines: lines)
        let block = CGRect(origin: place.origin, size: size)
        // Born round the dot in the last tenth of a second before the first character
        let scale = CGFloat(AnnotationRule.ease((player.clock - shown.wordsBegin + 0.1) / 0.1))
        var line = shown.target(at: now).flatMap { AnnotationRule.line(from: block, to: $0) }
        let share = CGFloat(min(max((player.clock - shown.wordsBegin) / AnnotationRule.lineTime, 0), 1))
        if let whole = line {
            line = share <= 0 ? nil : (whole.from, CGPoint(x: whole.from.x + (whole.to.x - whole.from.x) * share, y: whole.from.y + (whole.to.y - whole.from.y) * share))
        }
        var wipe: CGFloat?
        if let since = shown.leavingSince {
            var all = block
            if let line { all = all.union(CGRect(x: min(line.from.x, line.to.x), y: min(line.from.y, line.to.y), width: abs(line.to.x - line.from.x), height: abs(line.to.y - line.from.y))) }
            if shown === player.out.last, let at = player.pointerAt { all = all.union(CGRect(x: at.x - 4, y: at.y - 4, width: 24, height: 24)) }
            let edge = all.minX + CGFloat(now - since) * AnnotationRule.wipe * shown.view.look.zoom
            wipe = edge
            // The pointer stands on what is wiped: it goes with it, unless it is on its way to the next one
            if shown === player.out.last, let at = player.pointerAt, edge >= at.x { player.pointer.isHidden = true; player.pointerAt = nil; player.pointerWay = nil }
            if edge > all.maxX + 12 { shown.view.removeFromSuperview() }
        }
        shown.view.draw(block: block, counts: counts, scale: scale, line: line, wipe: wipe)
    }

    private func drawPointer(_ player: AnnotationPlayer, _ now: TimeInterval) {
        guard let way = player.pointerWay else { return }
        // Its target went, and only words without one are out
        guard let shown = player.out.last(where: { $0.targetTo != nil }) else {
            player.pointer.isHidden = true
            (player.pointerAt, player.pointerWay) = (nil, nil)
            return
        }
        guard let target = shown.target(at: now), player.clock >= way.since else { return }
        let rest = AnnotationRule.rest(on: target)
        let share = (player.clock - way.since) / way.takes, eased = CGFloat(AnnotationRule.ease(share))
        let at = CGPoint(x: way.from.x + (rest.x - way.from.x) * eased, y: way.from.y + (rest.y - way.from.y) * eased)
        player.pointerAt = at
        let ring = (player.clock - way.since - way.takes) / AnnotationRule.ringTime
        player.pointer.isHidden = shown.hiddenSince != nil
        player.pointer.place(tip: at, ring: (0..<1).contains(ring) ? ring : nil)
    }

    private func drawDot(_ player: AnnotationPlayer, _ now: TimeInterval) {
        if let waiting = player.waitingDot {
            let age = player.clock - waiting.since
            let beat = player.isPulsing && age > 0.6 && player.note.text == nil ? 0.075 * (1 - cos((age - 0.6) * 2 * .pi)) : 0
            player.dotAt = waiting.at
            player.dot.place(waiting.at, scale: CGFloat(AnnotationRule.ease(age / 0.23) * (1 + beat)), opacity: Float(min(age / 0.065, 1)), look: look)
            player.note.place(beside: waiting.at, in: area(), look: look)
            return
        }
        guard let shown = player.current, let way = player.dotWay, shown.hiddenSince == nil else {
            player.dotAt = nil
            player.dot.isHidden = true
            return
        }
        let place = shown.place(at: now)
        func at(_ counts: [Int]) -> CGPoint {
            let inside = shown.view.dotCentre(counts: counts)
            return CGPoint(x: place.minX + inside.x, y: place.minY + inside.y)
        }
        let age = player.clock - way.since
        if player.clock < shown.wordsBegin {
            guard age >= 0 else { return }
            let end = at([]), isBorn = way.takes == AnnotationRule.birth && way.from == end
            let share = CGFloat(AnnotationRule.smooth(age / way.takes))
            let centre = CGPoint(x: way.from.x + (end.x - way.from.x) * share, y: way.from.y + (end.y - way.from.y) * share)
            player.dotAt = centre
            player.dot.place(centre, scale: isBorn ? CGFloat(AnnotationRule.ease(age / 0.23)) : 1, opacity: isBorn ? Float(min(age / 0.065, 1)) : 1, look: shown.view.look)
            return
        }
        let centre = at(shown.counts)
        var scale: CGFloat = 1
        if let written = shown.writtenAt { scale = 1 - CGFloat(min(max((player.clock - written - AnnotationRule.dotRest) / AnnotationRule.dotShrink, 0), 1)) }
        player.dotAt = scale > 0 ? centre : nil
        player.dot.place(centre, scale: scale, opacity: 1, look: shown.view.look)
    }
}

// MARK: the HUD

extension HUD {
    /// Hand the stage what it needs to know of the HUD. Called once at launch.
    func startAnnotations() {
        // What a HUD before this one left is nobody's request any more
        for folder in [annotateDir, annotateShownDir] { try? FileManager.default.removeItem(atPath: folder) }
        annotations.area = { [weak self] in
            guard let self, let screen = NSScreen.main else { return .zero }
            return Self.fromTop(self.usableFrame(of: screen), of: screen)
        }
        annotations.surfaces = { [weak self] in self?.surfacesInSight() ?? [] }
        annotations.page = { [weak self] in
            guard let self, self.explainer.isInSight, let screen = NSScreen.main else { return nil }
            return Self.fromTop(self.explainer.panel.frame, of: screen)
        }
        annotations.isDemonstrating = { [weak self] in self?.demonstration != nil }
        annotations.world.list = { [weak self] question in
            let list = self?.side.list(of: question)
            return { list?.find($0) ?? .unknown }
        }
        annotations.world.takeAgain = { _ = appendedLineEnd(sideQuestionsPath, ["at": Int(Date().timeIntervalSince1970 * 1000), "id": $0, "kind": "look"]) }
        annotations.isPage = { [weak self] in $0 === self?.explainer.panel }
        annotations.showBlock = { [weak self] page, block, scrolls, then in
            guard let self else { then(.gone); return }
            self.explainer.block(page, block, scrolls: scrolls, then: then)
        }
    }

    /// Read new requests and bring what is out to this moment. Called by the 0.03 s timer.
    func updateAnnotations() {
        annotations.look = AnnotationLook(zoom: CGFloat(settings.value("annotation.zoom")), isDark: settings.isOn("annotation.dark"))
        annotations.poll(isStopped: isStopOn(), isHidden: hudHidden)
    }

    /// The target of the newest Annotation in Cocoa's coordinates, for {@link HUD.updateDimming}.
    func explainedAnnotation(on screen: NSScreen) -> (id: String, anchor: NSRect?)? {
        annotations.explained.map { ($0.id, NSRect(x: $0.target.minX, y: screen.frame.maxY - $0.target.maxY, width: $0.target.width, height: $0.target.height)) }
    }

    /// The HUD's own surfaces that words must not lie over. Layers over the whole display are none, and the Explainer
    /// stacks with the apps' windows.
    private func surfacesInSight() -> [CGRect] {
        guard let screen = NSScreen.main else { return [] }
        let clickThrough: [NSWindow] = [panel, caption.panel, keyDisplay.panel].compactMap { $0 }
        return NSApp.windows.filter { window in
            window.isVisible && window.alphaValue > 0 && window.isOnActiveSpace && window !== annotations.panel && window !== explainer.panel
                && (!window.ignoresMouseEvents || clickThrough.contains(window)) && window.frame.width < screen.frame.width * 0.95
        }.map { Self.fromTop($0.frame, of: screen) }
    }

    /// Where words of Annotations stand, from the bottom left. Read by the Note panel when a Note arrives.
    func annotationWords() -> [NSRect] {
        guard let screen = NSScreen.main else { return [] }
        // The same turn of the vertical axis leads back
        return annotations.written.map { Self.fromTop($0, of: screen) }
    }

    private static func fromTop(_ frame: NSRect, of screen: NSScreen) -> CGRect {
        CGRect(x: frame.minX, y: screen.frame.maxY - frame.maxY, width: frame.width, height: frame.height)
    }
}
