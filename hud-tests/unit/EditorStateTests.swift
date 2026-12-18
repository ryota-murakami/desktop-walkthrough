import Foundation

/// The name and window used by dw click-xy --expect. Called by the headless HUD suite.
func clickTargetTests(_ report: TestReport) {
    // Value: protects=issue 137 when an editable field contains the expected cell name
    //   fails_when=an editable value or a role by itself can authorize a click
    //   seam=the attributes returned by AX; no_claim=permission or real pointer delivery
    report.test("U420", "an unnamed text field containing B4 cannot confirm a click on cell B4") { expect in
        // Arrange
        let field = ["AXRole": "AXTextField", "AXValue": "B4"]
        let label = ["AXRole": "AXStaticText", "AXValue": "B4"]
        let named = ["AXRole": "AXTextField", "AXTitle": "", "AXDescription": "Name Box", "AXValue": "B4"]
        let titled = ["AXRole": "AXButton", "AXTitle": "Go", "AXDescription": "Navigate"]
        // Act and assert
        expect.equal(clickTargetName { field[$0] }, nil, "the editable value")
        expect.equal(clickTargetName { label[$0] }, "B4", "the static text")
        expect.equal(clickTargetName { named[$0] }, "Name Box", "the field description")
        expect.equal(clickTargetName { titled[$0] }, "Go", "the button title")
        expect.equal(clickTargetName { $0 == "AXValue" ? "B4" : nil }, nil, "an unreadable role")
    }

    // Value: protects=the click reaches the window named by --in even under a floating panel
    //   fails_when=another visible window or another AX owner can authorize a matching name
    //   seam=the focused window and hit test results; no_claim=AX permission or pointer delivery
    report.test("U460", "a floating panel cannot confirm B4 in the window below it") { expect in
        // Arrange
        let sheet = "Sheet" as NSString
        let panel = "Panel" as NSString
        // Act and assert
        expect.equal(clickTargetMatches(window: 1928, pid: 71, hitPID: 71, hitWindow: sheet,
                                        focusedWindow: sheet, windowAtPoint: 1928), true, "the intended window")
        expect.equal(clickTargetMatches(window: 1928, pid: 71, hitPID: 71, hitWindow: sheet,
                                        focusedWindow: sheet, windowAtPoint: 1929), false, "a panel covers the point")
        expect.equal(clickTargetMatches(window: 1928, pid: 71, hitPID: 71, hitWindow: panel,
                                        focusedWindow: sheet, windowAtPoint: 1928), false, "AX hit a different panel")
        expect.equal(clickTargetMatches(window: 1928, pid: 71, hitPID: 72, hitWindow: sheet,
                                        focusedWindow: sheet, windowAtPoint: 1928), false, "AX hit another process")
        expect.equal(clickTargetMatches(window: 1928, pid: 71, hitPID: 71, hitWindow: nil,
                                        focusedWindow: nil, windowAtPoint: 1928), false, "no AX window information")
    }
}
