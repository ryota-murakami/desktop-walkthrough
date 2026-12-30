// When to wait for a page that says nothing yet (issue 342). An app that draws with Chromium builds the tree of its page only
// once somebody asks for it, and one that was still starting when it was asked forgets it: it has to be asked again.
import Foundation

/// One look at a window, or at a place in it.
struct PageLook<Found> {
    let found: Found
    /// What is looked for is there.
    let isThere: Bool
    /// A web page among the elements says what is on it.
    let hasPage: Bool
    /// How many elements were read: as many at two looks, and the page is whole.
    let count: Int
}

/// Waits for pages that say nothing yet, and remembers which windows never had one.
///
/// Why it exists: the first look at a Chrome that had just started was waited for and every later one was not, so a button
/// that everybody could see was "not found" at once. Now each look waits as long as the page says nothing. An empty page never
/// says anything: after {@link mostInVain} whole waits its window is not waited for again until it has a page.
///
/// Called by `ScreenTargets.find` and `ScreenTargets.at`, each on a queue of its own.
final class PageWaits {
    /// How long one search waits in all, in seconds: the tree was there 2.1 to 2.3 s after Chrome and VS Code were asked
    /// (measured 2026-12-27).
    static let longest = 3.0
    /// So many whole waits in vain, and the window shows an empty page. Twelve seconds: an app is asked again every five.
    static let mostInVain = 4

    private let lock = NSLock()
    /// The whole waits in vain at each window, and when the last one that counted was over.
    private var inVain: [Int: (count: Int, until: Double)] = [:]
    private let clock: () -> Double
    private let pause: () -> Void

    init(clock: @escaping () -> Double = CFAbsoluteTimeGetCurrent, pause: @escaping () -> Void = { usleep(150_000) }) {
        (self.clock, self.pause) = (clock, pause)
    }

    /// Whether a window that says nothing may still have something to say.
    func isWorthAWait(_ window: Int) -> Bool { lock.withLock { (inVain[window]?.count ?? 0) < Self.mostInVain } }

    /// Look at a window until its page says what is on it, or the time is over.
    ///
    /// @param left - What is left of the search's {@link longest}: it is one for all its windows.
    /// @param first - The look that was made already. With a page in it nothing is waited for.
    /// @param ask - Asks the app to tell. Called before each look, so it has to know itself when an app was asked last.
    /// @returns The last look. Without a page, {@link isWorthAWait} says whether another try can find one.
    func look<Found>(at window: Int, left: inout Double, first: PageLook<Found>, ask: () -> Void, again: () -> PageLook<Found>) -> PageLook<Found> {
        if first.hasPage { lock.withLock { inVain[window] = nil } }
        guard !first.isThere, !first.hasPage else { return first }
        ask()
        guard isWorthAWait(window) else { return first }
        let began = clock(), isWhole = left >= Self.longest
        var seen = first
        while clock() - began < left {
            pause()
            ask()
            let before = seen.count
            seen = again()
            // The whole page is there, and what is looked for is not on it
            if seen.isThere || (seen.hasPage && seen.count == before) { break }
        }
        left = max(0, left - (clock() - began))
        // A wait that an earlier window of the search cut short says nothing about this one
        lock.withLock {
            if seen.hasPage {
                inVain[window] = nil
            } else if !seen.isThere, isWhole, began >= inVain[window]?.until ?? began {
                // Two names of one script are looked for side by side: the seconds they waited together count once
                inVain[window] = ((inVain[window]?.count ?? 0) + 1, clock())
            }
        }
        return seen
    }
}
