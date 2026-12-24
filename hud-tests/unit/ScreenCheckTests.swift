// Unit tests of hud/ScreenCheck.swift (U570 to U574): which window a target and a menu item name, and what counts as
// lying over a window a demonstration needs.
import Foundation

private let shop = ListedWindow(number: 12, pid: 71, app: "Shop", layer: 0, frame: CGRect(x: 0, y: 60, width: 864, height: 1040))
private let film = ListedWindow(number: 9, pid: 80, app: "Video", layer: 0, frame: CGRect(x: 0, y: 0, width: 1728, height: 1117))
private let overlay = ListedWindow(number: 5, pid: 90, app: "Pointer", layer: 0, frame: CGRect(x: 0, y: 0, width: 1728, height: 1117))

/// The window that takes a click: the first of WINDOWS there that is not click-through.
private func hit(_ windows: [ListedWindow], clickThrough: Set<Int> = []) -> (CGPoint) -> Int {
    { place in windows.first { !clickThrough.contains($0.number) && $0.frame.contains(place) }?.number ?? 0 }
}

func screenCheckTests(_ report: TestReport) {
    // Value: protects=issue 244: dw act sees that another app hides the window the user is to watch;
    //   fails_when=a window in front of it goes unseen, or one behind it counts; no_claim=the window server's own answers
    report.test("U570", "a window in front that takes the clicks covers the demonstration's window, and one behind it does not") { expect in
        // Arrange
        let small = ListedWindow(number: 7, pid: 81, app: "Player", layer: 3, frame: CGRect(x: 0, y: 60, width: 432, height: 520))
        let edge = ListedWindow(number: 8, pid: 82, app: "Notes", layer: 0, frame: CGRect(x: 840, y: 100, width: 600, height: 900))
        let inFront = [film, shop], behind = [shop, film], corner = [small, shop, film], overlapping = [edge, shop]
        // Act and assert
        expect.equal(coveringWindows(over: 12, among: inFront, hit: hit(inFront)), [CoveringWindow(number: 9, share: 100)], "the film in front")
        expect.equal(coveringWindows(over: 12, among: behind, hit: hit(behind)), [], "the film behind")
        expect.equal(coveringWindows(over: 12, among: overlapping, hit: hit(overlapping))?.map(\.number), [8], "a window over the last 24 pt")
        expect.equal(coveringWindows(over: 12, among: corner, hit: hit(corner)), [CoveringWindow(number: 7, share: 25)], "a small window over a quarter")
    }

    // Value: protects=issue 244: a tool that keeps a see-through window over the whole screen does not end every
    //   demonstration; fails_when=frames are compared instead of the clicks they take
    report.test("U571", "a click-through overlay over the whole screen covers nothing") { expect in
        // Arrange
        let windows = [overlay, shop, film]
        // Act
        let over = coveringWindows(over: 12, among: windows, hit: hit(windows, clickThrough: [5]))
        // Assert
        expect.equal(over, [], "the overlay lets every click through")
    }

    // Value: protects=a window with an empty part is not told as covered by what shows through it;
    //   fails_when=any other window that takes a click counts, whatever its order
    report.test("U572", "a window that shows through an empty part of the demonstration's window covers nothing, and a window off the screen is none") { expect in
        // Arrange
        let windows = [shop, film]
        // Act and assert
        expect.equal(coveringWindows(over: 12, among: windows, hit: { $0.x < 400 ? 9 : 12 }), [], "the film shows through the left part")
        expect.equal(coveringWindows(over: 13, among: windows, hit: { _ in 9 }), nil, "a window on another desktop")
    }

    // Value: protects=issue 244: dw act finds the Explainer, which no window list of dw holds, by the HUD's process and the
    //   frame it asked for; fails_when=another app's window there is taken for it, or an odd target reads as a window;
    //   detail=`--windows-over` finds a window by its id, or the Explainer by the HUD's process and its frame within 2
    //   pt (`windowNumber`)
    report.test("U573", "a window is named by its id, or by its process and frame within 2 pt") { expect in
        // Arrange
        let explainer = ListedWindow(number: 30, pid: 500, app: "StatusHUD", layer: 0, frame: CGRect(x: 864, y: 60, width: 864, height: 1040))
        let windows = [explainer, shop]
        // Act and assert
        expect.equal(windowNumber(named: "w-12", among: windows), 12, "an id")
        expect.equal(windowNumber(named: "500:864,61,864,1040", among: windows), 30, "the Explainer, 1 pt off")
        expect.equal(windowNumber(named: "71:864,60,864,1040", among: windows), 0, "another process")
        expect.equal(windowNumber(named: "500:0,60,864,1040", among: windows), 0, "another place")
        expect.equal(windowNumber(named: "Shop", among: windows), nil, "an app's name")
        expect.equal(windowNumber(named: "w-0", among: windows), nil, "no window has the number 0")
    }

    // Value: protects=issue 244: the way to a window on another desktop opens the window meant or none;
    //   fails_when=a part of a title is enough, or the first of two windows with one title is taken; no_claim=the menu itself;
    //   detail=`--show-window` chooses the item of the Window menu with the window's whole title, and none when two
    //   have it (`windowMenuItem`)
    report.test("U574", "the item of the Window menu is the one with the window's whole title, and none when two have it") { expect in
        // Arrange
        let items = ["Minimize", "Bring All to Front", "", "Acme Shop", "Acme Shop – Orders", "Inbox", "Inbox"]
        // Act and assert
        expect.equal(windowMenuItem(for: "Acme Shop", among: items), 3, "the whole title")
        expect.equal(windowMenuItem(for: "Acme", among: items), nil, "a part of a title")
        expect.equal(windowMenuItem(for: "Inbox", among: items), nil, "two windows with one title")
        expect.equal(windowMenuItem(for: "", among: items), nil, "a window without a title")
    }
}
