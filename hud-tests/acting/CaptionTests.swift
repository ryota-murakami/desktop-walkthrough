// The same demonstration and file exchange as dw say --near, on the scratch HUD.
import AppKit
@testable import StatusHUD

extension ActingCheck {
    /// Check the panel with two screen targets after the other acting checks have finished.
    func phaseCaption() {
        // Value: protects=issue 130, an orange Caption moves with the action and never takes input;
        //   fails_when=it acknowledges old text, covers the target, gains a control or survives handoff;
        //   seam=the actual HUD and a test demonstration; no_claim=a real click in a third-party app
        report.test("W214", "a Caption follows two targets without taking input and closes at handoff") { expect in
            // Arrange
            guard let screen = NSScreen.main else { expect.equal(false, true, "a display"); return }
            let area = hud.usableFrame(of: screen)
            try? FileManager.default.removeItem(atPath: askPath)
            Session.stop(false)
            Session.busy(true, turnId: "caption")
            Session.act(turnId: "caption")
            hud.refresh()
            finishFade()
            hud.refresh()
            let request = hud.demonstration?.trimmingCharacters(in: .newlines)
            expect.equal(request != nil, true, "the demonstration is approved")
            let panel = hud.caption.panel
            let focused = NSApp.keyWindow
            let first = NSRect(x: area.minX + 40, y: area.midY, width: 80, height: 28)
            let second = NSRect(x: area.maxX - 140, y: area.midY - 100, width: 100, height: 30)
            func show(_ id: String, _ text: String, _ frame: NSRect, _ owner: String? = nil) {
                let rect = [frame.minX, screen.frame.height - frame.maxY, frame.width, frame.height]
                let body: [String: Any] = ["id": id, "text": text, "anchor": rect, "demonstration": owner ?? request ?? ""]
                try? JSONSerialization.data(withJSONObject: body).write(to: URL(fileURLWithPath: captionPath), options: .atomic)
                hud.refresh()
            }
            func receipt() -> String? { try? String(contentsOfFile: captionShownPath, encoding: .utf8) }
            // Act and assert
            show("old", "前の操作です", first, "previous")
            expect.equal(panel.isVisible || exists(captionShownPath), false, "a stale demonstration")
            show("cell", "金額の小さい順に並べ替えます", first)
            expect.equal(receipt(), "cell", "cell acknowledged")
            expect.equal(hud.caption.label.stringValue, "金額の小さい順に並べ替えます", "sentence beside the cell")
            // This short sentence fits one line. Its final kana used to wrap by itself.
            let wide = NSRect(x: 0, y: 0, width: 420, height: 1000)
            let oneLine = ceil(hud.caption.label.cell?.cellSize(forBounds: wide).height ?? 0)
            expect.equal(hud.caption.label.frame.height, oneLine, "all fourteen characters on one line")
            expect.equal(panel.isVisible && panel.frame.minX >= first.maxX && area.contains(panel.frame), true, "cell stays clear")
            expect.equal(panel.contentView?.layer?.borderColor, NSColor.systemOrange.hudCG, "orange frame")
            expect.equal(panel.contentView?.subviews.count, 1, "only the label")
            expect.equal(panel.ignoresMouseEvents && !panel.canBecomeKey && !panel.canBecomeMain, true, "no input")
            show("button", "変更を保存します", second)
            expect.equal(receipt(), "button", "button acknowledged")
            expect.equal(hud.caption.label.stringValue, "変更を保存します", "replacement sentence")
            expect.equal(panel.isVisible && panel.frame.maxX <= second.minX && area.contains(panel.frame), true, "button stays clear")
            expect.equal(NSApp.keyWindow === focused, true, "no focus change")
            Session.endAct()
            hud.refresh()
            expect.equal(panel.isVisible || exists(captionShownPath), false, "hidden on handoff")
        }
    }
}
