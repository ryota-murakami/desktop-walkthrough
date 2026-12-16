// The acting check's first case (issue 80): the HUD starts the web processes of the Explainer and of the Note at
// its launch, before any page or Note is shown (W130). It runs before every other phase: any of them may show a
// page or a Note, and a view that has loaded one has its process whatever the launch did.
import AppKit

extension ActingCheck {
    /// W130: the web views of the Explainer and of the Note are warm before the first page and the first Note.
    func phaseWarmWebViews() {
        // Value: protects=issue 80: the first page and the first Note of a walkthrough do not wait for WebKit to start
        //   a process (in the VM `dw explain` waited 1.0 s for page 1 and 0.15 to 0.35 s for the pages after it): once
        //   the HUD is up, the web view of the Explainer and the one of the Note each have their process running, with
        //   no page and no Note shown;
        //   fails_when=the HUD's launch stops calling warmUp for one of the two (its process then starts at the first
        //   page or Note, as before), or a warm-up puts a panel on screen;
        //   why_new=no web view was loaded before its first page;
        //   seam=WebKit's own _webProcessIdentifier of each view, read by name (0 while no process was started);
        //   no_claim=how much sooner the first page shows (scripts/dw-bench measures that), and a HUD that starts with
        //   pages or kept Notes of an earlier session (they load at once and start the process themselves)
        report.test("W130", "the Explainer and the Note have their web process running before the first page or Note") { expect in
            // Arrange: the HUD as the check launched it, with nothing shown yet
            let explainer = hud.explainer
            let notes = hud.notePopup
            // Act: WebKit starts a process a moment after the first load was asked for
            let explainerWarm = reach(within: 10) { explainer.webProcessID != 0 }
            let noteWarm = reach(within: 10) { notes.webProcessID != 0 }
            // Assert
            expect.isTrue(explainerWarm, found: "no web process for the Explainer 10 s after the launch", expected: "its process running")
            expect.isTrue(noteWarm, found: "no web process for the Note 10 s after the launch", expected: "its process running")
            expect.isTrue(explainer.webProcessID != notes.webProcessID || !explainerWarm,
                          found: "one process for both views (\(explainer.webProcessID))", expected: "a process of its own for each view")
            expect.equal(explainer.panel.isVisible, false, "the Explainer's panel on screen after the warm-up")
            expect.equal(notes.panel.isVisible, false, "the Note panel on screen after the warm-up")
        }
    }
}
