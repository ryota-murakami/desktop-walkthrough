// A page handed to the Explainer's web view leaves its timing mark then, and the render mark when the
// page says it drew (issue 80). The check's own page posts that report; nothing is clicked.
import AppKit
@testable import StatusHUD

extension ActingCheck {
    /// W179: the hand-over file is not later than the render mark, and neither file appears with no timing log.
    func phaseTimingPage() {
        // Value: protects=issue 80: giving a page to its web view leaves timing/pages/<build>.in at that moment,
        //   and the page's rendered report leaves timing/pages/<build> no earlier than that; with no timing folder
        //   neither file is made and the folder is not created;
        //   fails_when=the hand-over is missing, it is dated after the render (the drawing would be counted as dw),
        //   or a page shown with no walkthrough log creates timing/pages;
        //   seam=a page of the check's own, loaded by the running Explainer the way dw explain's page is;
        //   no_claim=the id the rule accepts (U370) and the split dw timing makes of the two times (scripts/dw-check)
        report.test("W179", "a page handed to its web view leaves its hand-over mark no later than the render mark, and neither without a timing log") { expect in
            // Arrange
            let build = "0B1C2D3E-4F50-4A6B-8C7D-9E0F1A2B3C4D"
            let timing = "\(scratch)/timing"
            let pages = "\(scratch)/explain/pages"
            try? FileManager.default.createDirectory(atPath: timing, withIntermediateDirectories: true)
            try? FileManager.default.createDirectory(atPath: pages, withIntermediateDirectories: true)
            let html = """
            <!doctype html><meta charset="utf-8">
            <script id="dw-data" type="application/json">{"n":1,"buildId":"\(build)"}</script>
            <script>try { window.webkit.messageHandlers.dw.postMessage({type:"rendered", page:1, buildId:"\(build)", diagrams:0, errors:[]}); } catch (e) {}</script>
            """
            try? html.write(toFile: "\(pages)/001.html", atomically: true, encoding: .utf8)
            settings.set("explain.visible", 1)
            let index = "{\"current\":1,\"pages\":[{\"n\":1,\"title\":\"timing\",\"step\":\"\",\"file\":\"pages/001.html\"}]}"
            // Act: the HUD's own refresh reads the index and loads the page
            try? index.write(toFile: explainIndexPath, atomically: true, encoding: .utf8)
            let handed = "\(timing)/pages/\(build).in"
            let rendered = "\(timing)/pages/\(build)"
            let marks = reach(within: 8) {
                FileManager.default.fileExists(atPath: handed) && FileManager.default.fileExists(atPath: rendered)
            }
            let handedAt = (try? FileManager.default.attributesOfItem(atPath: handed))?[.modificationDate] as? Date
            let renderedAt = (try? FileManager.default.attributesOfItem(atPath: rendered))?[.modificationDate] as? Date
            // Act: the log is gone, and the page is handed over again under another build
            try? FileManager.default.removeItem(atPath: timing)
            let other = "1797340000123-4242-7"
            let again = """
            <!doctype html><meta charset="utf-8">
            <script id="dw-data" type="application/json">{"n":1,"buildId":"\(other)"}</script>
            <script>try { window.webkit.messageHandlers.dw.postMessage({type:"rendered", page:1, buildId:"\(other)", diagrams:0, errors:[]}); } catch (e) {}</script>
            """
            try? again.write(toFile: "\(pages)/001.html", atomically: true, encoding: .utf8)
            let rewritten = "{\"current\":1,\"pages\":[{\"n\":1,\"title\":\"again\",\"step\":\"\",\"file\":\"pages/001.html\"}]}"
            try? rewritten.write(toFile: explainIndexPath, atomically: true, encoding: .utf8)
            spin(1)
            // Assert
            expect.isTrue(marks, found: "handed \(FileManager.default.fileExists(atPath: handed)), rendered \(FileManager.default.fileExists(atPath: rendered))",
                          expected: "both marks within 8 s")
            if let handedAt, let renderedAt {
                expect.isTrue(handedAt <= renderedAt, found: "handed \(handedAt), rendered \(renderedAt)",
                              expected: "the hand-over no later than the render")
            } else {
                expect.isTrue(false, found: "handed \(String(describing: handedAt)), rendered \(String(describing: renderedAt))",
                              expected: "a time on each mark")
            }
            expect.isTrue(!FileManager.default.fileExists(atPath: timing), found: "timing exists after it was removed",
                          expected: "no timing folder, and neither mark, when the page is handed over again")
        }
    }
}
