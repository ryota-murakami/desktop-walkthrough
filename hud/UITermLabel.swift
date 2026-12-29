// The UI term label (issue 356): with the setting `show UI term on hover` on, it names the part of the HUD under a pointer
// that rests, as GLOSSARY.md does. The names and rules are in UITermRules.swift.
import AppKit
import WebKit

/// What is under the pointer.
struct UITermFound: Equatable {
    /// The first line of the label.
    let words: String
    /// The second one; nil without a help text.
    let help: String?
    /// Which part it is: two buttons with one name are two.
    let id: String
    /// Where the part is, in Cocoa screen coordinates.
    let place: NSRect
}

/// Finds the named part of the HUD at a place on the screen.
///
/// Why it exists: many surfaces of the HUD let every event through (the Annotation, the Screen border), so AppKit tells them
/// nothing of the pointer, and the parts of a page are in no view. This one asks the windows from front to back, then the
/// views, then the page. Owned by {@link UITermLabel}.
final class UITermFinder {
    /// The Menu bar item's icon, handed over by the HUD at launch; nil while it is not in the menu bar.
    var menuBarIcon: () -> NSView? = { nil }
    /// The number of the window that takes a click at a place, 0 for none; a check gives another one.
    var windowAt: (NSPoint) -> Int = { NSWindow.windowNumber(at: $0, belowWindowWithWindowNumber: 0) }

    /// A window whose views have an answer. A page has still to be asked about its part.
    private struct Candidate {
        let view: NSView
        let surface: UITerm?
        let part: UITerm?
        let help: String?
        /// The page under the pointer and the place in it, in CSS px.
        let page: (web: WKWebView, place: CGPoint)?
    }

    /// Asked of a page: the nearest name around the place, else that of a drawing that lets the pointer through (the Reading
    /// frame, by its line; the Reading rail), and the nearest `title`. A page of explainer/ has its names in a table by
    /// selector (`dwUITerms`), the Mirror on its elements (`data-ui-term`).
    private static let question = """
    const names = Object.entries(window.dwUITerms || {}), through = Object.entries(window.dwUITermsThrough || {});
    const near = (r, d) => x >= r.left - d && x <= r.right + d && y >= r.top - d && y <= r.bottom + d;
    const inner = (r, d) => x > r.left + d && x < r.right - d && y > r.top + d && y < r.bottom - d;
    const drawn = through.find(([, selector]) => {
      const element = document.querySelector(selector);
      if (!element) return false;
      const style = getComputedStyle(element), r = element.getBoundingClientRect();
      if (style.visibility !== 'visible' || style.display === 'none' || +style.opacity === 0) return false;
      // Of one with a border only the border is drawn
      return near(r, 3) && !(parseFloat(style.borderTopWidth) > 0 && inner(r, 5));
    });
    const at = document.elementFromPoint(x, y);
    let named = '', part = null;
    for (let element = at; element && !named; element = element.parentElement) {
      named = element.dataset?.uiTerm || (names.find(([, selector]) => element.matches(selector)) || [''])[0];
      part = element;
    }
    if (drawn && !(at && at.closest('button'))) [named, part] = [drawn[0], document.querySelector(drawn[1])];
    // An element that draws no box of its own (`display: contents`) is where its first child is
    const box = named && part ? (getComputedStyle(part).display === 'contents' ? part.firstElementChild || part : part).getBoundingClientRect() : null;
    const titled = at && at.closest('[title]');
    return [named, titled ? titled.title : '', box ? [box.left, box.top, box.width, box.height] : []];
    """

    /// Look at a place.
    ///
    /// @param point - In Cocoa screen coordinates.
    /// @param skipping - The label's own window.
    /// @param then - Called on the main thread, once: at once, or after a page answered.
    func find(at point: NSPoint, skipping label: NSWindow, then: @escaping (UITermFound?) -> Void) {
        ask(candidates(at: point, skipping: label)[...], then)
    }

    private func candidates(at point: NSPoint, skipping label: NSWindow) -> [Candidate] {
        let hit = windowAt(point)
        // Another app's window takes the click there: the HUD's windows that take clicks lie under it
        let isCovered = hit != 0 && NSApp.window(withWindowNumber: hit) == nil
        var found: [Candidate] = [], last: [Candidate] = []
        for number in (NSWindow.windowNumbers(options: []) ?? []).map(\.intValue) {
            guard let window = NSApp.window(withWindowNumber: number), window !== label, window.isVisible, window.alphaValue > 0,
                  window.frame.contains(point), let root = window.contentView, window.ignoresMouseEvents || !isCovered,
                  let candidate = look(in: root, at: window.convertPoint(fromScreen: point)) else { continue }
            // What lies dark under it is what the user points at: Dimming is named where nothing else is
            if candidate.surface == .dimming { last.append(candidate) } else { found.append(candidate) }
        }
        // The menu bar draws the icon in a process of its own: the icon's window is in no list here, and knows its place
        if let icon = menuBarIcon(), let window = icon.window, window.frame.contains(point), !isUnderMenuBar(hit) {
            // The line of the Screen border lies over the menu bar, and the room beside it counts: the icon goes before it
            let item = Candidate(view: icon, surface: .menuBarItem, part: .menuBarItem, help: icon.helpText, page: nil)
            found.insert(item, at: found.firstIndex { $0.surface == .screenBorder } ?? found.endIndex)
        }
        return found + last
    }

    /// Whether the window that takes the click belongs under the menu bar: an app in full screen has the menu bar away, and the
    /// icon's window keeps its place all the same. For the menu bar itself macOS answers with 0 or with a window of its level.
    private func isUnderMenuBar(_ number: Int) -> Bool {
        guard number != 0, let id = CGWindowID(exactly: number),
              let window = (CGWindowListCopyWindowInfo([.optionIncludingWindow], id) as? [[String: Any]])?.first,
              let level = window[kCGWindowLayer as String] as? Int else { return false }
        return level < NSWindow.Level.mainMenu.rawValue
    }

    /// The first candidate with a name. A page that has none for the place falls back to its surface, else to the next window.
    private func ask(_ candidates: ArraySlice<Candidate>, _ then: @escaping (UITermFound?) -> Void) {
        guard let first = candidates.first else { return then(nil) }
        func answer(part: String?, help: String?, place: NSRect?) {
            guard first.surface != nil || part != nil else { return self.ask(candidates.dropFirst(), then) }
            let words = UITermRule.words(surface: first.surface?.rawValue, part: part ?? first.part?.rawValue)
            then(UITermFound(words: words, help: help ?? first.help, id: "\(ObjectIdentifier(first.view).hashValue) \(words)",
                             place: place ?? first.view.window?.convertToScreen(first.view.convert(first.view.bounds, to: nil)) ?? .zero))
        }
        guard let page = first.page else { return answer(part: nil, help: nil, place: nil) }
        page.web.callAsyncJavaScript(Self.question, arguments: ["x": page.place.x, "y": page.place.y], in: nil, in: .page) { result in
            // A page whose process has gone gives an error: the surface alone is named
            let said = (try? result.get()) as? [Any] ?? []
            func words(_ index: Int) -> String? { (said.indices.contains(index) ? said[index] as? String : nil).flatMap { $0.isEmpty ? nil : $0 } }
            answer(part: words(0), help: words(1), place: Self.place(of: said.last as? [Double], in: page.web))
        }
    }

    /// A box of a page, in CSS px from its top left corner, on the screen.
    private static func place(of box: [Double]?, in web: WKWebView) -> NSRect? {
        guard let box, box.count == 4, let window = web.window else { return nil }
        let zoom = web.pageZoom, height = CGFloat(box[3]) * zoom, top = CGFloat(box[1]) * zoom
        let inWeb = NSRect(x: CGFloat(box[0]) * zoom, y: web.isFlipped ? top : web.bounds.height - top - height, width: CGFloat(box[2]) * zoom, height: height)
        return window.convertToScreen(web.convert(inWeb, to: nil))
    }

    /// The innermost named view of a window at a place, with the outermost name around it.
    private func look(in root: NSView, at place: NSPoint) -> Candidate? {
        guard let view = Self.named(in: root, at: place) else { return nil }
        var terms: [UITerm] = [], up: NSView? = view, help: String?
        while let current = up {
            if let term = current.uiTerm { terms.append(term) }
            if help == nil { help = current.helpText }
            up = current.superview
        }
        // A label inside a named part can say more than the part: the whole title of a folded Note
        let inner = Self.innermost(in: view, at: place)?.helpText
        var page: (WKWebView, CGPoint)?
        if let web = view as? WKWebView {
            let inWeb = web.convert(place, from: nil)
            page = (web, CGPoint(x: inWeb.x / web.pageZoom, y: (web.isFlipped ? inWeb.y : web.bounds.height - inWeb.y) / web.pageZoom))
        }
        return Candidate(view: view, surface: terms.last, part: terms.first, help: inner ?? help, page: page)
    }

    /// The front one of the innermost views at a place that have a name, or are a page.
    private static func named(in view: NSView, at place: NSPoint) -> NSView? {
        guard isThere(view, place) else { return nil }
        // A page's own subviews are WebKit's
        if view is WKWebView { return view }
        for child in view.subviews.reversed() { if let found = named(in: child, at: place) { return found } }
        guard view.uiTerm != nil, view.uiTermArea?(view.convert(place, from: nil)) ?? true else { return nil }
        return view
    }

    private static func innermost(in view: NSView, at place: NSPoint) -> NSView? {
        guard isThere(view, place), !(view is WKWebView) else { return nil }
        for child in view.subviews.reversed() { if let found = innermost(in: child, at: place) { return found } }
        return view
    }

    private static func isThere(_ view: NSView, _ place: NSPoint) -> Bool {
        !view.isHidden && view.alphaValue > 0 && view.bounds.contains(view.convert(place, from: nil))
    }
}

/// The label itself.
///
/// Why it exists: the user asks for a change to a part of the HUD and does not know what it is called. Created and owned by
/// {@link HUD}, which calls {@link UITermLabel.step} from its fast timer and {@link UITermLabel.apply} when the setting
/// changes. It takes no click, no key and no focus.
final class UITermLabel {
    let panel = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
    private let name = NSTextField(labelWithString: "")
    private let help = NSTextField(wrappingLabelWithString: "")
    let finder = UITermFinder()
    private var watch = UITermRest()
    /// What the label says now; nil while it is away.
    private(set) var shown: UITermFound?
    /// The part that was pressed: it stays without a label until the pointer has left it.
    private var pressed: UITermFound?
    /// Counts what makes the answer of a page too late: a move, a scroll, a press, the setting.
    private var turn = 0
    /// True while a page has not answered yet. It is not asked again: the answer still holds while the pointer rests.
    private var isAsking = false
    /// Counts the presses, and the setting: only the last press says which part stays without a label.
    private var presses = 0
    private var isOn = false

    /// The area of a screen the label may take: {@link HUD.usableFrame}, handed over by the HUD at launch.
    var usableFrame: (NSScreen) -> NSRect = { $0.frame }
    /// The pointer, the mouse and the clock. The acting check puts its own here.
    var pointer: () -> NSPoint = { NSEvent.mouseLocation }
    var isHeld: () -> Bool = { NSEvent.pressedMouseButtons != 0 }
    var counts: () -> (clicks: UInt32, scrolls: UInt32) = {
        func count(_ type: CGEventType) -> UInt32 { CGEventSource.counterForEventType(.combinedSessionState, eventType: type) }
        return (count(.leftMouseDown) &+ count(.rightMouseDown) &+ count(.otherMouseDown), count(.scrollWheel))
    }
    var clock: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }

    static let padding = CGSize(width: 10, height: 7)
    static let widest: CGFloat = 380

    init() {
        // Beside the effects layer, the highest level a window of the HUD has: ordered in last, it lies over that one too
        panel.level = NSWindow.Level(rawValue: NSWindow.Level.statusBar.rawValue + 1)
        panel.collectionBehavior = hudCollectionBehavior
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.ignoresMouseEvents = true
        panel.hidesOnDeactivate = false
        let root = NSView()
        root.wantsLayer = true
        root.layer?.cornerRadius = 7
        root.layer?.cornerCurve = .continuous
        root.layer?.backgroundColor = NSColor(calibratedWhite: 0.1, alpha: 1).cgColor
        root.layer?.borderColor = NSColor.white.withAlphaComponent(0.28).cgColor
        root.layer?.borderWidth = 1
        panel.contentView = root
        name.font = .systemFont(ofSize: 13, weight: .semibold)
        name.textColor = .white
        help.font = .systemFont(ofSize: 12)
        help.textColor = NSColor.white.withAlphaComponent(0.75)
        help.maximumNumberOfLines = 4
        for label in [name, help] { root.addSubview(label) }
    }

    /// Follow the setting: the help texts go into the label, or back into tooltips.
    func apply(isOn: Bool) {
        self.isOn = isOn
        HelpTexts.areInLabel = isOn
        watch = UITermRest()
        pressed = nil
        presses += 1
        if !isOn { leave() }
    }

    /// Called by the HUD's fast timer.
    ///
    /// @param isHidden - The user has hidden the HUD.
    func step(isHidden: Bool) {
        guard isOn else { return }
        guard !isHidden else { return leave() }
        let place = pointer(), counts = counts()
        if let pressed, !pressed.place.contains(place) { self.pressed = nil }
        switch watch.step(pointer: place, clicks: counts.clicks, scrolls: counts.scrolls, isHeld: isHeld(), now: clock()) {
        case .wait: break
        case .leave: leave()
        case .press:
            leave()
            // Not `look`: the button is still down at the next step, which would drop the answer of a page as too late
            presses += 1
            let press = presses
            finder.find(at: place, skipping: panel) { [weak self] found in
                guard let self, self.presses == press else { return }
                self.pressed = found
            }
        case .look:
            look(at: place) { [weak self] found in
                guard let self else { return }
                if found?.id != self.pressed?.id { self.pressed = nil }
                guard let found, self.pressed == nil else { return self.leave() }
                self.show(found, at: place)
            }
        }
    }

    /// Ask what is at a place. An answer that comes after the pointer went on is dropped.
    private func look(at place: NSPoint, then: @escaping (UITermFound?) -> Void) {
        guard !isAsking else { return }
        isAsking = true
        let asked = turn
        finder.find(at: place, skipping: panel) { [weak self] found in
            guard let self, self.turn == asked else { return }
            self.isAsking = false
            then(found)
        }
    }

    private func leave() {
        turn += 1
        isAsking = false
        guard shown != nil else { return }
        shown = nil
        panel.orderOut(nil)
    }

    private func show(_ found: UITermFound, at place: NSPoint) {
        guard found != shown || !panel.isVisible else { return }
        guard let screen = NSScreen.main else { return }
        name.stringValue = found.words
        help.stringValue = found.help ?? ""
        help.isHidden = found.help == nil
        let most = Self.widest - 2 * Self.padding.width
        func size(_ label: NSTextField) -> NSSize {
            let size = label.cell?.cellSize(forBounds: NSRect(x: 0, y: 0, width: most, height: 400)) ?? .zero
            return NSSize(width: min(most, ceil(size.width)), height: ceil(size.height))
        }
        let first = size(name), second = found.help == nil ? .zero : size(help)
        let gap: CGFloat = found.help == nil ? 0 : 2
        let whole = NSSize(width: max(first.width, second.width) + 2 * Self.padding.width, height: first.height + gap + second.height + 2 * Self.padding.height)
        panel.setFrame(UITermRule.frame(pointer: place, size: whole, in: usableFrame(screen)), display: false)
        help.frame = NSRect(x: Self.padding.width, y: Self.padding.height, width: second.width, height: second.height)
        name.frame = NSRect(x: Self.padding.width, y: Self.padding.height + second.height + gap, width: first.width, height: first.height)
        panel.orderFrontOnActiveSpace()
        shown = found
    }
}
