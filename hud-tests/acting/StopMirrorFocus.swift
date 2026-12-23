// Phase J of the acting check (issue 28): pressing Stop opens the Mirror if closed and puts the keyboard in its
// Input box, under the feed and under the page alike, also when the Mirror is already open; it never
// force-focuses when resuming or concealed (W60, W63). The app the keyboard goes back to is read again each time
// the box takes the keyboard or the Mirror becomes key (W159). W61 and W62 held a focus that waited until the
// Mirror's page was ready; they went when the Input box became the HUD's own (issue 98): it takes the keyboard
// at once.
import AppKit
@testable import StatusHUD

extension ActingCheck {
    // MARK: J, Stop opens Mirror and focuses Input box

    /// True when the Input box's text view is the Mirror's first responder.
    private var isInputBoxFocused: Bool { hud.mirror.firstResponder === hud.inputBox.textView }

    /// W60, W63 and W159: Stop-triggered Mirror open and Input box focus, and the app the keyboard goes back to.
    func phaseStopMirrorFocus() {
        let savedLastOtherApp = lastOtherApp
        defer {
            // Restore clean scratch state before phaseLayout() runs
            try? FileManager.default.removeItem(atPath: mirrorSuspendPath)
            if hudHidden { hud.toggleHidden() }
            if isStopOn() { Session.stop(false) }
            settings.set("mirror.visible", 0)
            try? FileManager.default.removeItem(atPath: mirrorPageDir)
            try? FileManager.default.removeItem(atPath: mirrorTranscriptPath)
            try? FileManager.default.removeItem(atPath: mirrorOwnerPath)
            hud.mirror.makeFirstResponder(nil)
            hud.mirrorPreviousApp = nil
            lastOtherApp = savedLastOtherApp
            hud.pendingInput = nil
            hud.pendingBar.removeFromSuperlayer()
            hud.reloadFeed(force: true)
            hud.refresh()
            reach { self.hud.lastActivity == .waiting && !self.hud.mirror.isVisible }
        }
        let otherApps = NSWorkspace.shared.runningApplications.filter {
            !$0.isTerminated && $0.processIdentifier != ProcessInfo.processInfo.processIdentifier
        }
        let firstApp = otherApps.first
        let secondApp = otherApps.dropFirst().first

        // W60. Value: protects=issue 28: pressing Stop opens a closed Mirror, activates it and puts the keyboard in
        //   the Input box, under the feed and under a page that has not yet said it is ready, also when the Mirror is
        //   already open; resuming never force-focuses; the app to give the keyboard back to is the one in front
        //   before each Stop;
        //   fails_when=toggleStop skips focusMirrorInput, misses an already-open Mirror, focuses on resume, waits for
        //   the page, or keeps a stale app;
        //   no_claim=real OS app activation (main.swift replaces hud.activateMirror so the scratch HUD never steals focus)
        report.test("W60", "Stop opens a closed Mirror and puts the keyboard in the Input box, under the feed and under a page not yet ready; an already-open Mirror too; resume does not") { expect in
            // Arrange
            if isStopOn() { Session.stop(false) }
            settings.set("mirror.visible", 0)
            hud.mirror.makeFirstResponder(nil)
            hud.mirrorPreviousApp = nil
            if let firstApp { lastOtherApp = firstApp }
            hud.reloadFeed(force: true)
            let closedBefore = !hud.mirror.isVisible
            let activationsBeforeStop = mirrorActivations

            // Act 1: press Stop while the Mirror is closed
            hud.toggleStop()
            let openedVisible = hud.mirror.isVisible
            let openedSetting = settings.isOn("mirror.visible")
            let openedActivations = mirrorActivations
            let openedFocused = isInputBoxFocused
            let openedPreviousApp = hud.mirrorPreviousApp

            // Act 2: clear the first responder and press Stop again (resuming)
            hud.mirror.makeFirstResponder(nil)
            let activationsBeforeResume = mirrorActivations
            hud.toggleStop()
            let resumedStopped = isStopOn()
            let resumedActivations = mirrorActivations
            let resumedFocused = isInputBoxFocused

            // Act 3: switch apps between Stops without Esc or Return; press Stop with the Mirror already open
            if let secondApp { lastOtherApp = secondApp }
            let alreadyOpenBefore = hud.mirror.isVisible && settings.isOn("mirror.visible")
            let activationsBeforeAlreadyOpen = mirrorActivations
            hud.toggleStop()
            let alreadyOpenActivations = mirrorActivations
            let alreadyOpenFocused = isInputBoxFocused
            let refreshedPreviousApp = hud.mirrorPreviousApp

            // Act 4: the page takes the feed's place (a stub that never says it is ready); the Mirror closed; Stop
            hud.toggleStop()
            settings.set("mirror.visible", 0)
            hud.mirror.makeFirstResponder(nil)
            try? FileManager.default.createDirectory(atPath: mirrorPageDir, withIntermediateDirectories: true)
            try? "<!doctype html><html><body></body></html>\n".write(toFile: mirrorPagePath, atomically: true, encoding: .utf8)
            try? "issue-28-session\n".write(toFile: mirrorOwnerPath, atomically: true, encoding: .utf8)
            try? "{\"sessionId\":\"issue-28-session\",\"rows\":[]}\n".write(toFile: mirrorTranscriptPath, atomically: true, encoding: .utf8)
            let activationsBeforePagedStop = mirrorActivations
            hud.toggleStop()
            let pagedShown = !hud.mirrorPage.webView.isHidden
            let pagedReady = hud.mirrorPage.isReady
            let pagedActivations = mirrorActivations
            let pagedFocused = isInputBoxFocused
            let pagedBoxShown = !hud.inputBox.isHidden && hud.inputBox.frame.height > 0

            // Assert
            expect.equal(closedBefore, true, "Mirror starts closed")
            expect.equal(openedSetting, true, "mirror.visible turned on when Stop opens closed Mirror")
            expect.equal(openedVisible, true, "Mirror window visible after Stop")
            expect.equal(openedActivations, activationsBeforeStop + 1, "activateMirror called once when Stop opens Mirror")
            expect.equal(openedFocused, true, "the Input box is the Mirror's first responder after Stop opens the Mirror")
            if let firstApp {
                expect.isTrue(openedPreviousApp === firstApp, found: String(describing: openedPreviousApp?.processIdentifier),
                              expected: "mirrorPreviousApp set from lastOtherApp (\(firstApp.processIdentifier))")
            }
            expect.equal(resumedStopped, false, "Stop cleared on second press")
            expect.equal(resumedActivations, activationsBeforeResume, "resuming Stop does not activate Mirror")
            expect.equal(resumedFocused, false, "resuming Stop does not force-focus the Input box")
            expect.equal(alreadyOpenBefore, true, "Mirror is already open before third Stop")
            expect.equal(alreadyOpenActivations, activationsBeforeAlreadyOpen + 1, "activateMirror called when Stop pressed with Mirror already open")
            expect.equal(alreadyOpenFocused, true, "the Input box is the first responder when Stop is pressed with the Mirror already open")
            if let secondApp {
                expect.isTrue(refreshedPreviousApp === secondApp, found: String(describing: refreshedPreviousApp?.processIdentifier),
                              expected: "mirrorPreviousApp refreshed to new lastOtherApp (\(secondApp.processIdentifier))")
            }
            expect.equal(pagedShown, true, "the Mirror's page shown in the feed's place at the fourth Stop")
            expect.equal(pagedReady, false, "the page said it is ready")
            expect.equal(pagedActivations, activationsBeforePagedStop + 1, "activateMirror called when Stop opens the Mirror with its page")
            expect.equal(pagedFocused, true, "the Input box is the first responder under a page that is not ready yet")
            expect.equal(pagedBoxShown, true, "the Input box shown under the page")
        }

        // W63. Value: protects=issue 28 concealment guards: Stop while the HUD is hidden or the Mirror is suspended
        //   never activates the HUD and never puts the keyboard in the Input box;
        //   fails_when=Stop steals focus while the HUD is concealed;
        //   no_claim=real claudeInFront CGWindowList (covered by U162/U163)
        report.test("W63", "Stop never activates or focuses Mirror while HUD is hidden or Mirror is suspended") { expect in
            // Arrange 1: hide the entire HUD
            if isStopOn() { Session.stop(false) }
            settings.set("mirror.visible", 0)
            hud.mirror.makeFirstResponder(nil)
            hud.toggleHidden()
            let activationsBeforeHiddenStop = mirrorActivations

            // Act 1: press Stop while hudHidden is true
            hud.toggleStop()
            let alphaWhileHidden = hud.mirror.alphaValue
            let activationsAfterHiddenStop = mirrorActivations
            let focusedWhileHidden = isInputBoxFocused

            // Arrange 2: unhide HUD, then create mirror-suspend
            hud.toggleStop()
            settings.set("mirror.visible", 0)
            hud.toggleHidden()
            FileManager.default.createFile(atPath: mirrorSuspendPath, contents: Data())
            let activationsBeforeSuspendStop = mirrorActivations

            // Act 2: press Stop while mirror-suspend is present
            hud.toggleStop()
            let alphaWhileSuspended = hud.mirror.alphaValue
            let activationsAfterSuspendStop = mirrorActivations
            let focusedWhileSuspended = isInputBoxFocused

            // Assert
            expect.equal(alphaWhileHidden, 0, "Mirror remains concealed while hudHidden")
            expect.equal(activationsAfterHiddenStop, activationsBeforeHiddenStop, "Stop while hudHidden does not activate Mirror")
            expect.equal(focusedWhileHidden, false, "the Input box is the first responder after Stop while hudHidden")
            expect.equal(alphaWhileSuspended, 0, "Mirror remains concealed while mirror-suspend exists")
            expect.equal(activationsAfterSuspendStop, activationsBeforeSuspendStop, "Stop while mirror-suspend does not activate Mirror")
            expect.equal(focusedWhileSuspended, false, "the Input box is the first responder after Stop while mirror-suspend exists")
        }

        // W159. Value: protects=issue 98's review: the app the keyboard goes back to is read again each time the box
        //   takes the keyboard (a click on it) and each time the Mirror becomes the key window (a click while the box
        //   already was the first responder), so switching apps in between never leaves a stale one;
        //   fails_when=the app is read at a summon or a Stop only, and Esc gives the keyboard to the app from before;
        //   no_claim=the real click and the real activation (P5 to P7 of the pointer check); the keyboard is not given back here
        report.test("W159", "the app the keyboard goes back to is read again when the box takes the keyboard and when the Mirror becomes key") { expect in
            // Arrange: the Mirror open, the box without the keyboard, one app in front before
            try? FileManager.default.removeItem(atPath: mirrorSuspendPath)
            if isStopOn() { Session.stop(false) }
            settings.set("mirror.visible", 1)
            reach { self.hud.mirror.isVisible }
            hud.mirror.makeFirstResponder(nil)
            hud.mirrorPreviousApp = nil
            if let firstApp { lastOtherApp = firstApp }

            // Act 1: the box takes the keyboard, as at a click on it
            hud.mirror.makeFirstResponder(hud.inputBox.textView)
            let afterTakingKeyboard = hud.mirrorPreviousApp

            // Act 2: another app comes to the front; then the Mirror becomes key with the box still its first responder
            if let secondApp { lastOtherApp = secondApp }
            hud.windowDidBecomeKey(Notification(name: NSWindow.didBecomeKeyNotification, object: hud.mirror))
            let afterBecomingKey = hud.mirrorPreviousApp

            // Assert
            if let firstApp {
                expect.isTrue(afterTakingKeyboard === firstApp, found: String(describing: afterTakingKeyboard?.processIdentifier),
                              expected: "the app in front before the box took the keyboard (\(firstApp.processIdentifier))")
            }
            if let secondApp {
                expect.isTrue(afterBecomingKey === secondApp, found: String(describing: afterBecomingKey?.processIdentifier),
                              expected: "the app in front before the Mirror became key (\(secondApp.processIdentifier))")
            }
            expect.equal(firstApp != nil, true, "another app runs beside the check (without one nothing was compared)")
            // The keyboard is not given back: a scratch HUD activates nobody's app
            hud.mirrorPreviousApp = nil
            hud.mirror.makeFirstResponder(nil)
        }
    }
}
