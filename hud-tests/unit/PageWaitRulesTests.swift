// Unit tests of hud/PageWaitRules.swift (U686 to U689 and U709, issues 342 and 378): which look at a page that says nothing yet is waited for, for how
// long, and when a page counts as empty.
import Foundation

/// An app whose page tells what is on it some seconds after it heard that somebody asks, on a clock of its own.
private final class MadeUpApp {
    var now = 0.0
    /// When it hears a question; what was asked before is forgotten.
    var hearsFrom = 0.0
    /// How long it needs then; nil for an empty page.
    var needs: Double? = 2.2
    var names: Set<String> = ["Go to Shipping"]
    private var asked: [Double] = []
    private lazy var waits = PageWaits(clock: { self.now }, pause: { self.now += 0.125 })

    private var hasPage: Bool {
        guard let needs, let heard = asked.first(where: { $0 >= hearsFrom }) else { return false }
        return now >= heard + needs
    }

    private func look(for name: String) -> PageLook<String> {
        // A look takes its time too. Sixteenths of a second, which add up without a rest
        now += 0.0625
        return PageLook(found: hasPage && names.contains(name) ? name : "-", isThere: hasPage && names.contains(name), hasPage: hasPage, count: hasPage ? 40 : 9)
    }

    /// Look for a name as `ScreenTargets.find` does. Gives what came of it and how long it took, in tenths of a second.
    func find(_ name: String, window: Int = 1, left: Double = PageWaits.longest) -> String {
        let began = now
        var left = left
        let seen = waits.look(at: window, left: &left, first: look(for: name), ask: {
            // The app is asked every five seconds at most, as `ScreenTargets.ask` does
            if self.now - (self.asked.last ?? -10) > 5 { self.asked.append(self.now) }
        }, again: { self.look(for: name) })
        let says = seen.isThere ? "found" : seen.hasPage || !waits.isWorthAWait(window) ? "not found" : "asleep"
        return "\(says) \(Int(((now - began) * 10).rounded()))"
    }
}

func pageWaitRulesTests(_ report: TestReport) {
    // Value: protects=issue 342: a button that everybody sees is found in a Chrome that has just started, also at the second try
    //   fails_when=only the first look at an app is waited for: the second one ends at once, as it did, or the app is not
    //   asked again though it forgot the first question; seam=a made-up app and clock; no_claim=when a real Chrome hears it (the VM)
    report.test("U686", "each look at a page that says nothing yet is waited for, and the app is asked again") { expect in
        let app = MadeUpApp()
        app.hearsFrom = 1
        // Asked at 0 s, which it forgets, and again after 5 s: its page is there at about 7.3 s
        let said = [app.find("Go to Shipping"), app.find("Go to Shipping"), app.find("Go to Shipping")]
        expect.equal(said.map { $0.components(separatedBy: " ")[0] }, ["asleep", "asleep", "found"], "what each look says")
        expect.equal(said.prefix(2).map { $0.components(separatedBy: " ").last }, ["31", "31"], "how long the first two wait")
        expect.isTrue(app.now < 7.8, found: "\(app.now) s", expected: "found within half a second after the page is there")
    }

    // Value: protects=a wrong name is corrected at once; fails_when=a name that is not on a page that is there costs 3 s, at the first
    //   look or at a later one, or the end of the wait is not taken when the page is whole
    report.test("U687", "a name that is not on a page is said to be missing as soon as the page is whole") { expect in
        let app = MadeUpApp()
        app.needs = 1
        expect.equal(app.find("Go to Shiping"), "not found 14", "while the page comes: two looks at the whole page")
        expect.equal([app.find("Go to Shiping"), app.find("Go to Shipping")], ["not found 1", "found 1"], "on a page that is there")
    }

    // Value: protects=an empty page does not cost every later look its wait, and nobody is sent to try again for ever
    //   fails_when=about:blank says "try again" at each look; or a window that had a page and lost it (a page that loads) is
    //   given up with it
    report.test("U688", "a page that never says anything counts as empty after four waits, until it has something on it") { expect in
        let app = MadeUpApp()
        app.needs = nil
        expect.equal((0..<5).map { _ in app.find("Run") }, ["asleep 31", "asleep 31", "asleep 31", "not found 31", "not found 1"], "an empty page")
        expect.equal(app.find("Run", window: 2), "asleep 31", "another window of the same app")
        app.needs = 0
        expect.equal(app.find("Go to Shipping"), "found 1", "the page has come")
        app.needs = nil
        expect.equal(app.find("Go to Shipping"), "asleep 31", "it is gone again, as another one loads")
    }

    // Value: protects=a page that needs up to twelve seconds is still waited for when a script names several things on it: their
    //   searches run side by side since issue 378; fails_when=waits that overlap are added up, so that a page counts as empty after
    //   half the time and the agent hears that a right name is not there; seam=a made-up clock, the second wait inside the first
    report.test("U709", "waits for one page that overlap count once") { expect in
        var now = 0.0, isInside = false
        var side: () -> Void = {}
        let waits = PageWaits(clock: { now }, pause: {
            now += 0.125
            guard !isInside else { return }
            isInside = true
            side()
            isInside = false
        })
        func wait() {
            var left = PageWaits.longest
            _ = waits.look(at: 1, left: &left, first: PageLook(found: "", isThere: false, hasPage: false, count: 9), ask: {}, again: { PageLook(found: "", isThere: false, hasPage: false, count: 9) })
        }
        side = wait
        // Act: pairs of waits, each pair about three seconds long
        var isWorth: [Bool] = []
        for _ in 0..<4 {
            wait()
            isWorth.append(waits.isWorthAWait(1))
        }
        expect.equal(isWorth, [true, true, true, false], "worth another wait after each pair, at \(now) s")
    }

    // Value: protects=dw annotate hears of the HUD within its limit of 15 s: five windows that say nothing do not wait 3 s each
    //   fails_when=each window has a wait of its own, or a window that was looked at after the time was over counts as empty
    report.test("U689", "the windows of one search share one wait, and one that got none of it is not given up") { expect in
        var now = 0.0, left = PageWaits.longest
        let waits = PageWaits(clock: { now }, pause: { now += 0.125 })
        let silent = PageLook(found: 0, isThere: false, hasPage: false, count: 9)
        for _ in 0..<6 {
            left = PageWaits.longest
            for window in 1...5 { _ = waits.look(at: window, left: &left, first: silent, ask: {}, again: { silent }) }
        }
        // Four searches wait for the first window and give it up, two for the second
        expect.isTrue(now < 6 * 3.2, found: "\(now) s", expected: "3 s for each of the six searches")
        expect.equal((1...3).map(waits.isWorthAWait), [false, true, true], "which windows may still say something")
    }
}
