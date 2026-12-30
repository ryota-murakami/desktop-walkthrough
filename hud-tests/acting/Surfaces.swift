// The acting check's cases of the HUD's windows as the window server stacks and shows them (issue 84): the
// Explainer's level (W120), which windows join every desktop (W123), the material under the bar and the Mirror
// (W126), what takes a click where a corner resize handle meets a close button (W127), and the levels of every
// window (W128). Read from the HUD's own windows and views. It runs after the Notes and before the layouts,
// which move the bar.
import AppKit
@testable import StatusHUD

extension ActingCheck {
    // MARK: the surfaces' windows

    /// W120, W123, W126 to W128: levels, desktops, materials and clicks at a corner.
    func phaseSurfaces() {
        // Value: protects=the user reads the Mirror's state whole and presses − on a Mirror as narrow as this Mac's: 397 pt, where
        //   ○ 待機中（メッセージ待ち） ran 13 pt under that button; fails_when=a state is wider than the room before the zoom
        //   buttons, is cut with …, or stays short once the Mirror is wide again;
        //   seam=the Bridge's state file and the frames of the real Mirror; no_claim=how it looks (the pictures of the pull request)
        report.test("W531", "the Mirror's state stands whole and clear of the zoom buttons at every width") { expect in
            let frame = hud.mirror.frame, wasVisible = settings.isOn("mirror.visible")
            defer {
                Session.busy(false)
                hud.mirror.setFrame(frame, display: true)
                settings.set("mirror.visible", wasVisible ? 1 : 0)
                hud.refresh()
            }
            settings.set("mirror.visible", 1)
            var words: [String] = []
            for width in [864.0, 397, 360, 864] {
                hud.mirror.setFrame(NSRect(x: frame.minX, y: frame.minY, width: width, height: max(frame.height, 420)), display: true)
                for (name, state) in [("idle", { Session.busy(false) }), ("busy", { Session.busy(true) }), ("no Bridge", { Session.noBridge() })] as [(String, () -> Void)] {
                    // Act
                    state()
                    hud.refresh()
                    hud.mirrorRoot.layoutSubtreeIfNeeded()
                    // Assert
                    let label = hud.mirrorStateLabel, needed = label.intrinsicContentSize.width
                    words.append(label.stringValue)
                    expect.isTrue(label.frame.maxX <= hud.mirrorZoomOut.frame.minX && label.frame.width >= needed - 0.5,
                                  found: "\(label.stringValue) from \(label.frame.minX) to \(label.frame.maxX), \(needed) pt needed", expected: "whole, and before \(hud.mirrorZoomOut.frame.minX): \(name) at \(width) pt")
                }
            }
            // At 360 pt the system's font decides which of its two the missing Bridge has
            let narrow = words.remove(at: 8)
            expect.isTrue(["（Bridge 未接続）", "Bridge 未接続"].contains(narrow), found: narrow, expected: "one of the two for a missing Bridge")
            expect.equal(words, ["○ 待機中（メッセージ待ち）", "● 作業中", "（Bridge 未接続）", "○ 待機中", "● 作業中", "（Bridge 未接続）",
                                 "○ 待機中", "● 作業中", "○ 待機中（メッセージ待ち）", "● 作業中", "（Bridge 未接続）"], "the words at 864, 397, 360 and 864 pt")
            // Act: the same session waits on while the Mirror gets narrow and wide again
            Session.busy(false)
            hud.refresh()
            let waiting = [864.0, 360, 864].map { width -> String in
                hud.mirror.setFrame(NSRect(x: frame.minX, y: frame.minY, width: width, height: max(frame.height, 420)), display: true)
                hud.mirrorRoot.layoutSubtreeIfNeeded()
                hud.refresh()
                return hud.mirrorStateLabel.stringValue
            }
            // Assert
            expect.equal(waiting, ["○ 待機中（メッセージ待ち）", "○ 待機中", "○ 待機中（メッセージ待ち）"], "the words of one waiting session at 864, 360 and 864 pt")
        }

        // Value: protects=issue 84, the code under the Explainer could not be read: the panel stayed above the editor
        //   whatever was clicked, as it floated above every app like the bar. By default it stacks at the ordinary
        //   level, so a click in the editor puts the editor in front; 常に手前 (explain.floating) keeps it on top, and
        //   off again it is ordinary;
        //   fails_when=Explainer.applyLevel floats the panel by default, or the setting does not reach it;
        //   why_new=no case read the Explainer's level;
        //   seam=settings.set, as the settings card's switch sets it;
        //   no_claim=the window server's stacking against another app's window (the level decides it)
        report.test("W120", "the Explainer stacks like an ordinary window by default, and above every app only while 常に手前 is on") { expect in
            // Arrange: the setting as a new install has it
            let byDefault = SettingsStore.setting("explain.floating")?.defaultValue
            let atLaunch = hud.explainer.panel.level
            // Act
            settings.set("explain.floating", 1)
            reach(within: 1) { self.hud.explainer.panel.level == .floating }
            let floating = hud.explainer.panel.level
            settings.set("explain.floating", 0)
            reach(within: 1) { self.hud.explainer.panel.level == .normal }
            let back = hud.explainer.panel.level
            // Assert
            expect.equal(byDefault, 0, "the default of explain.floating")
            expect.equal(atLaunch, .normal, "the Explainer's level at launch with the default setting")
            expect.equal(floating, .floating, "the Explainer's level with 常に手前 on")
            expect.equal(back, .normal, "the Explainer's level with 常に手前 off again")
        }

        // Value: protects=issue 84, the Explainer and the Note covered the user's mail on another desktop: only the
        //   status bar and the screen border join every desktop; a page, a Note, a question, the Mirror, the settings
        //   Dialog and the Key display stay on the desktop where they were shown, and come to the active desktop only
        //   when ordered in again (transient);
        //   fails_when=a surface but the bar and the border gets canJoinAllSpaces (hudCollectionBehavior) again, or
        //   loses .transient (it would come back to its old desktop when a new page asks for it here);
        //   why_new=no case read a window's collection behaviour;
        //   seam=the windows' own collectionBehavior;
        //   no_claim=a desktop switch (no case moves between desktops)
        report.test("W123", "only the status bar and the screen border show on every desktop; the other surfaces stay on the desktop where they were shown") { expect in
            // Arrange
            var everywhere: [(String, NSWindow)] = [("the status bar", hud.panel)]
            if let border = hud.screenBorder { everywhere.append(("the border window", border)) }
            var staying: [(String, NSWindow)] = [("the Explainer", hud.explainer.panel), ("the Note panel", hud.notePanel.panel),
                                                 ("the Dialog", hud.dialog.panel), ("the Mirror", hud.mirror), ("the Key display", hud.keyDisplay.panel)]
            if let card = hud.settingsCard.list?.window { staying.append(("the settings card", card)) }
            staying += hud.codePreviews.panels.map { ("a code preview", $0.panel as NSWindow) }
            // Act & Assert
            for (name, window) in everywhere {
                expect.equal(window.collectionBehavior.contains(.canJoinAllSpaces), true, "\(name) on every desktop")
            }
            for (name, window) in staying {
                expect.equal(window.collectionBehavior.contains(.canJoinAllSpaces), false, "\(name) on every desktop")
                expect.equal(window.collectionBehavior.contains(.transient), true, "\(name) coming to the active desktop when ordered in")
            }
            expect.isTrue(everywhere.count >= 2 && staying.count >= 6, found: "\(everywhere.count) windows on every desktop and \(staying.count) others read",
                          expected: "the bar, a border window and six surfaces at least")
        }

        // Value: protects=issue 84, the status line could not be read over the menu bar or a page of text: behind the
        //   tint of the bar and of the Mirror lies a material that blurs what they cover (behind the window), pinned
        //   to active because the HUD's windows never are; under Liquid Glass the glass holds the bar's tint instead;
        //   fails_when=makeHUDMaterial leaves the state to follow the window (inactive: no blur), blends within the
        //   window, or the material goes from under a tint (a half-transparent colour with nothing behind it);
        //   why_new=no case read the material;
        //   seam=the HUD's own views (barContent, barMaterial, box, mirrorRoot, mirrorMaterial, mirrorTint);
        //   no_claim=the blur the window server draws, and the opaque look under Reduce transparency (AppKit's)
        report.test("W126", "the bar and the Mirror blur what they cover: a material behind their tint, active though the HUD's windows never are") { expect in
            // Arrange & Act: the order of the views, back to front
            let mirrorViews = hud.mirrorRoot.subviews
            let mirrorMaterial = mirrorViews.firstIndex { $0 === hud.mirrorMaterial }, mirrorTint = mirrorViews.firstIndex { $0 === hud.mirrorTint }
            let barViews = hud.barContent.subviews
            let barMaterial = barViews.firstIndex { $0 === hud.barMaterial }, barTint = barViews.firstIndex { $0 === hud.box }
            // Assert: the Mirror
            expect.isTrue(mirrorMaterial != nil && mirrorTint != nil && mirrorMaterial! < mirrorTint!,
                          found: "the Mirror's material at \(String(describing: mirrorMaterial)) and its tint at \(String(describing: mirrorTint)) among its views",
                          expected: "the material behind the tint")
            expect.equal(hud.mirrorMaterial.state, .active, "the state of the Mirror's material")
            expect.equal(hud.mirrorMaterial.blendingMode, .behindWindow, "the blending of the Mirror's material")
            // Assert: the bar, with its material or its glass
            if hud.barUsesGlass {
                expect.isTrue(hud.barGlass?.superview === hud.barContent && barMaterial == nil,
                              found: "the glass in the bar: \(hud.barGlass?.superview === hud.barContent), the material: \(barMaterial != nil)",
                              expected: "the glass behind the bar's tint, and no material")
            } else {
                expect.isTrue(barMaterial != nil && barTint != nil && barMaterial! < barTint!,
                              found: "the bar's material at \(String(describing: barMaterial)) and its tint at \(String(describing: barTint)) among its views",
                              expected: "the material behind the tint")
                expect.equal(hud.barMaterial.state, .active, "the state of the bar's material")
                expect.equal(hud.barMaterial.blendingMode, .behindWindow, "the blending of the bar's material")
            }
        }

        // Value: protects=issue 84, a click near the top-right corner of a panel resized it instead of closing it: where
        //   the corner resize handle of the Explainer and of the Mirror meets the close button, the close button takes
        //   the click; on its middle too; 2 pt inside the panel's corner, beside the button, the handle still resizes;
        //   fails_when=pinEdgeHandles lays the handles over the header's buttons (no below:), or the corner handle is
        //   added after them;
        //   why_new=W18 reads where a code preview's buttons are, not which view takes a click;
        //   seam=the panel's own hitTest at points in its window, as AppKit asks it for a click;
        //   no_claim=a click by the real pointer, and the Note and the code preview (no corner handle there)
        report.test("W127", "a click on the close button of the Explainer and of the Mirror closes, also where the corner resize handle meets it, and the corner beside it resizes") { expect in
            let explainerClose = views(IconButton.self, in: hud.explainer.panel.contentView).first { $0.accessibilityLabel() == "Explainer を閉じる" }
            for (name, panel, close) in [("the Explainer", hud.explainer.panel as NSWindow, explainerClose), ("the Mirror", hud.mirror as NSWindow, hud.mirrorCloseButton)] {
                // Arrange: the panel laid out, its close button and its top-right corner handle, in the window's coordinates
                guard let root = panel.contentView, let close,
                      let corner = views(EdgeResizeHandle.self, in: root).first(where: { $0.edges == [.right, .top] }) else {
                    expect.isTrue(false, found: "\(name): no close button or no top-right corner handle", expected: "both, in the panel's views")
                    continue
                }
                root.layoutSubtreeIfNeeded()
                let button = close.convert(close.bounds, to: nil), handle = corner.convert(corner.bounds, to: nil)
                let overlap = button.intersection(handle)
                /// The view a click at a point of the window reaches.
                func hit(_ point: NSPoint) -> NSView? { root.hitTest(root.superview?.convert(point, from: nil) ?? point) }
                /// True when a view is the close button or lies inside it.
                func isClose(_ view: NSView?) -> Bool { view.map { $0 === close || $0.isDescendant(of: close) } ?? false }
                // Act
                let atMiddle = hit(NSPoint(x: button.midX, y: button.midY))
                let atOverlap = overlap.isEmpty ? nil : hit(NSPoint(x: overlap.midX, y: overlap.midY))
                let atCorner = hit(NSPoint(x: handle.maxX - 2, y: handle.maxY - 2))
                // Assert
                expect.isTrue(!overlap.isEmpty, found: "\(name): the close button at \(button) and the corner handle at \(handle) do not meet",
                              expected: "a part of the close button the corner handle lies under (the case checks nothing otherwise)")
                expect.isTrue(isClose(atMiddle), found: "\(name): \(String(describing: atMiddle.map { type(of: $0) })) at the close button's middle", expected: "the close button")
                expect.isTrue(isClose(atOverlap), found: "\(name): \(String(describing: atOverlap.map { type(of: $0) })) where the corner handle meets the close button",
                              expected: "the close button")
                expect.isTrue(atCorner === corner, found: "\(name): \(String(describing: atCorner.map { type(of: $0) })) 2 pt inside the panel's top-right corner",
                              expected: "the corner resize handle")
            }
        }

        // Value: protects=issue 84, a window at screen-saver level and a non-activating text panel: no window of the HUD
        //   lies above the status bar's level but the effects layer, one level above it (screen-saver level kept macOS
        //   from switching desktops); the Mirror is no non-activating panel, so a click in it makes the HUD the app in
        //   front and dictation reaches its box;
        //   fails_when=a surface is put at screen-saver level (or any level above status bar + 1), or the Mirror becomes
        //   a non-activating panel again;
        //   why_new=W12 reads the border's level alone;
        //   seam=the windows NSApp lists, the system's own (a status item's, a tool tip's, a menu's) left out by the bundle
        //   their class comes from;
        //   no_claim=desktop switching itself, and focus going back on Enter or Esc (W61)
        report.test("W128", "no window of the HUD lies above the status bar's level but the effects layer, and the Mirror takes the keyboard when clicked") { expect in
            // Arrange: the HUD's own windows are plain windows and panels, or of a class this program defines. The
            // system's own (a menu's, a tool tip's, SPRoundedWindow at the pop-up menu's level in the VM) come from a
            // framework's bundle and are left out
            let windows = NSApp.windows.filter { window in
                let name = String(describing: type(of: window))
                return name == "NSPanel" || name == "NSWindow" || Bundle(for: type(of: window)) == Bundle.main
            }
            // Act
            let above = windows.filter { $0.level.rawValue > NSWindow.Level.statusBar.rawValue + 1 }
            // Assert
            expect.isTrue(windows.count >= 8, found: "\(windows.count) windows of the HUD read", expected: "the bar, the border, the Explainer, the Note, the card, the Mirror, the settings card, the Key display and the effects layer")
            expect.equal(above.map { "\(type(of: $0)) at level \($0.level.rawValue)" }, [], "the HUD's windows above status bar + 1 (\(NSWindow.Level.statusBar.rawValue + 1))")
            expect.equal(hud.mirror.styleMask.contains(.nonactivatingPanel), false, "the Mirror is a non-activating panel")
            expect.equal(hud.mirror.canBecomeKey, true, "the Mirror can take the keyboard")
        }
    }
}
