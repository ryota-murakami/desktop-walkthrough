// W300 of the acting check: the Status bar with Liquid Glass on (`bar.liquidGlass`), as this Mac's bar runs every day
// (issue 186). Read from the HUD's own views; with captures allowed, from a capture of the bar's window too. The bar
// takes the glass only with Reduce transparency off; with it on (as on GitHub's hosted Macs) it keeps its material.
import AppKit
@testable import StatusHUD

extension ActingCheck {
    /// W300: Liquid Glass on, Stop on and off under it, then Liquid Glass off again.
    ///
    /// Why it exists: the bar's glass is a view of its own around the bar's controls; no other case turns it on, and a
    /// change of that code (the bar's controls left outside the glass's content, a glass that keeps the running tint
    /// when stopped, a material left behind when the glass goes, or a glass mounted under Reduce transparency) would
    /// pass every other case. Called by {@link ActingCheck.run}, last.
    func phaseLiquidGlass() {
        // Value: protects=issue 186: the bar with Liquid Glass on, as this Mac runs it (Reduce transparency off): its
        //   controls (the box) are the glass's content, laid out where they were without it; the glass's tint is the
        //   running one, the stopped one while Stop is on, and the running one again after; the stop button (解除) is
        //   drawn over the glass; turned off, the bar's material and box are back and no glass is left. With Reduce
        //   transparency on, the setting mounts no glass and the bar keeps its material (LiquidGlassRule.usesGlass);
        //   fails_when=the box is left outside the glass (hidden under it) or the material stays under the glass, the
        //   controls move when the glass comes, the tint keeps the running colour when stopped, the button is not drawn
        //   over the glass (or, with captures allowed, no capture of it comes back), the glass stays after the setting
        //   is off, or a glass is mounted under Reduce transparency;
        //   why_new=no case turned bar.liquidGlass on; a hand comparison in the VM found 0 pixels differing (issue 186);
        //   seam=the setting written as the settings card writes it; the views of the HUD; the session's own Reduce
        //   transparency (off in the Cua VM, on on GitHub's hosted Macs); the capture of the bar's window by its number
        //   when captures are allowed (the window's pixels, nothing over it);
        //   no_claim=how the glass looks (the system draws it), and each branch of Reduce transparency in one run
        report.test("W300", "with Liquid Glass on the bar's controls sit in the glass's content where they sat, the glass's tint follows Stop, the 解除 button is drawn over it, and turned off the material is back; with Reduce transparency on the bar keeps its material") { expect in
            // Arrange: the bar as it is, without glass
            let glassBefore = settings.isOn("bar.liquidGlass")
            let reduceTransparency = DisplayOptions.reduceTransparency
            defer {
                settings.set("bar.liquidGlass", glassBefore ? 1 : 0)
                if isStopOn() { Session.stop(false) }
                hud.refresh()
            }
            settings.set("bar.liquidGlass", 0)
            hud.refresh()
            hud.box.layoutSubtreeIfNeeded()
            let stopFrame = hud.stopButton.convert(hud.stopButton.bounds, to: nil)
            let labelFrame = hud.sentenceLabel.convert(hud.sentenceLabel.bounds, to: nil)
            // Act: Liquid Glass on
            settings.set("bar.liquidGlass", 1)
            guard !reduceTransparency else {
                // Under Reduce transparency the setting mounts no glass: the bar keeps its material and box
                spin(0.2)
                hud.refresh()
                expect.equal([hud.barUsesGlass, hud.barGlass == nil], [false, true], "no glass under Reduce transparency")
                expect.equal([hud.barMaterial.superview === hud.barContent, hud.box.superview === hud.barContent], [true, true],
                             "the material and the box stay the bar's under Reduce transparency")
                return
            }
            let mounted = reach { self.hud.barUsesGlass && self.hud.barGlass != nil }
            hud.box.layoutSubtreeIfNeeded()
            let inGlass = (hud.barGlass?.contentView === hud.box, hud.barGlass?.superview === hud.barContent, hud.barMaterial.superview == nil)
            let movedStop = hud.stopButton.convert(hud.stopButton.bounds, to: nil)
            let movedLabel = hud.sentenceLabel.convert(hud.sentenceLabel.bounds, to: nil)
            let runningTint = sameColour(hud.barGlass?.tintColor, hud.barGlassTintColor(stopped: false))
            // Act: Stop on, and off again
            Session.stop(true)
            hud.refresh()
            let stoppedTint = reach { self.sameColour(self.hud.barGlass?.tintColor, self.hud.barGlassTintColor(stopped: true)) }
            let drawn = capturesAllowed ? buttonDrawnOverGlass() : nil
            Session.stop(false)
            hud.refresh()
            let runningAgain = reach { self.sameColour(self.hud.barGlass?.tintColor, self.hud.barGlassTintColor(stopped: false)) }
            // Act: Liquid Glass off
            settings.set("bar.liquidGlass", 0)
            let unmounted = reach { !self.hud.barUsesGlass && self.hud.barGlass == nil }
            let back = (hud.barMaterial.superview === hud.barContent, hud.box.superview === hud.barContent)

            // Assert
            expect.equal(mounted, true, "the bar took the glass")
            expect.equal([inGlass.0, inGlass.1, inGlass.2], [true, true, true],
                         "the box is the glass's content, the glass is in the bar, and the material is out")
            expect.near(Double(movedStop.minX), Double(stopFrame.minX), within: 0.5, "the stop button's left edge in the window")
            expect.near(Double(movedStop.width), Double(stopFrame.width), within: 0.5, "the stop button's width")
            expect.near(Double(movedLabel.minX), Double(labelFrame.minX), within: 0.5, "the line's left edge in the window")
            expect.near(Double(movedLabel.midY), Double(labelFrame.midY), within: 0.5, "the line's height in the window")
            expect.equal([runningTint, stoppedTint, runningAgain], [true, true, true],
                         "the glass's tint: running, stopped while Stop is on, running again after")
            // With captures allowed, a capture that did not come back is a failure, never a button that passed unseen
            if capturesAllowed {
                expect.isTrue((drawn ?? 0) >= 200,
                              found: drawn.map { "the brightest channel across the 解除 button's middle row: \($0)" }
                                  ?? "no capture of the bar's window with the 解除 button's middle row in it",
                              expected: "200 or more: the button's white title drawn over the glass")
            }
            expect.equal(unmounted, true, "the glass went when the setting went off")
            expect.equal([back.0, back.1], [true, true], "the material and the box are the bar's again")
        }
    }

    /// Whether two colours are the same in sRGB, within 1 % per channel (a colour's space may differ after a round trip).
    func sameColour(_ found: NSColor?, _ expected: NSColor) -> Bool {
        guard let found = found?.usingColorSpace(.sRGB), let expected = expected.usingColorSpace(.sRGB) else { return false }
        return abs(found.redComponent - expected.redComponent) <= 0.01 && abs(found.greenComponent - expected.greenComponent) <= 0.01
            && abs(found.blueComponent - expected.blueComponent) <= 0.01 && abs(found.alphaComponent - expected.alphaComponent) <= 0.01
    }

    /// The brightest channel across the middle row of the stop button in a capture of the bar's window, or nil when no
    /// picture came back or that row is not in it. The button's title is white: drawn over the glass, it is there.
    func buttonDrawnOverGlass() -> Int? {
        spin(0.3)
        guard let picture = capture(hud.panel, as: "liquid-glass") else { return nil }
        let rect = hud.stopButton.convert(hud.stopButton.bounds, to: nil)
        let scale = Double(picture.width) / Double(max(1, hud.panel.frame.width))
        let row = Int((Double(hud.panel.frame.height) - Double(rect.midY)) * scale)
        let first = max(0, Int(Double(rect.minX) * scale)), last = min(picture.width, Int(Double(rect.maxX) * scale))
        guard first < last, row >= 0, row < picture.height else { return nil }
        var brightest = 0
        for x in first..<last {
            let colour = picture.colour(x, row)
            brightest = max(brightest, max(colour.red, max(colour.green, colour.blue)))
        }
        return brightest
    }
}
