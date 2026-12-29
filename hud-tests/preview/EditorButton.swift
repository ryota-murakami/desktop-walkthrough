// W70 of the preview check: a press on a Code preview's editor button starts that editor's own launcher with the file
// on this Mac and the matched line, and says on the Status bar when the launcher fails (issue 173). The editor is a
// stand-in the check makes and starts: an app with Devin Desktop's bundle id, whose launcher writes down what it got.
import AppKit
@testable import StatusHUD

extension PreviewCheck {
    /// The stand-in editor: an app bundle in the scratch folder with the bundle id of Devin Desktop (an editor the VM and
    /// the hosted runners lack), its main program an accessory app that runs until it is ended, and its launcher
    /// (`Contents/Resources/app/bin/devin-desktop`, as `CodeEditor.Launcher.goto` names it) a script that writes its
    /// arguments, one a line, into a file it renames to `arguments` once they are all there (the check reads the file
    /// as soon as it is there), and exits 1 while a file named `fails` lies beside the bundle.
    ///
    /// @returns The bundle's URL, or why it could not be made.
    func makeStandInEditor() -> Result<URL, StandInError> {
        let app = URL(fileURLWithPath: "\(scratch)/stand-in-editor/Devin Desktop.app")
        let contents = app.appendingPathComponent("Contents")
        let bin = contents.appendingPathComponent("Resources/app/bin")
        let macOS = contents.appendingPathComponent("MacOS")
        try? FileManager.default.removeItem(at: app)
        do {
            try FileManager.default.createDirectory(at: bin, withIntermediateDirectories: true)
            try FileManager.default.createDirectory(at: macOS, withIntermediateDirectories: true)
            let plist: [String: Any] = ["CFBundleIdentifier": "com.exafunction.windsurf", "CFBundleName": "Devin Desktop",
                                        "CFBundleExecutable": "stand-in", "CFBundlePackageType": "APPL", "LSUIElement": true]
            let data = try PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0)
            try data.write(to: contents.appendingPathComponent("Info.plist"))
            let source = scratch + "/stand-in-editor/main.swift"
            try "import AppKit\nNSApplication.shared.setActivationPolicy(.accessory)\nNSApplication.shared.run()\n"
                .write(toFile: source, atomically: true, encoding: .utf8)
            let launcher = bin.appendingPathComponent("devin-desktop")
            let folder = scratch + "/stand-in-editor"
            try ("#!/bin/bash\nprintf '%s\\n' \"$@\" > '\(folder)/arguments.part'\n"
                + "/bin/mv -f '\(folder)/arguments.part' '\(folder)/arguments'\n[ -e '\(folder)/fails' ] && exit 1\nexit 0\n")
                .write(to: launcher, atomically: true, encoding: .utf8)
            try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: launcher.path)
            let build = Process()
            build.executableURL = URL(fileURLWithPath: "/usr/bin/swiftc")
            build.arguments = ["-O", source, "-o", macOS.appendingPathComponent("stand-in").path]
            build.standardOutput = FileHandle.nullDevice
            build.standardError = FileHandle.nullDevice
            try build.run()
            build.waitUntilExit()
            guard build.terminationStatus == 0 else { return .failure(.notBuilt) }
        } catch {
            return .failure(.notWritten(error.localizedDescription))
        }
        return .success(app)
    }

    /// Why the stand-in editor is not there to press for.
    enum StandInError: Error, CustomStringConvertible {
        case notWritten(String), notBuilt, alreadyRunning, notStarted
        var description: String {
            switch self {
            case .notWritten(let why): return "its bundle could not be written (\(why))"
            case .notBuilt: return "its program did not build (/usr/bin/swiftc)"
            case .alreadyRunning: return "an app with Devin Desktop's bundle id runs already: quit it first"
            case .notStarted: return "it did not start within 10 s"
            }
        }
    }

    /// The stand-in editor's launch, whose app may come after W70 stopped waiting for it.
    ///
    /// Why it exists: a stand-in that starts after the wait is not there yet when W70 ends it by its bundle, and it
    /// runs on, so the next run of W70 finds an app with that bundle id and fails. The launch's own completion handler
    /// gives the app, at whatever time; W70 ends that app, now or when it comes.
    final class StandInLaunch: @unchecked Sendable {
        private let lock = NSLock()
        private var app: NSRunningApplication?
        private var answered = false
        private var over = false

        /// The launch's completion handler (on a queue of AppKit's): keep the app, or end it if W70 is over.
        func arrived(_ app: NSRunningApplication?) {
            lock.lock()
            defer { lock.unlock() }
            answered = true
            if over { app?.forceTerminate() } else { self.app = app }
        }

        /// Whether the launch has answered, with its app or with an error.
        var hasAnswered: Bool {
            lock.lock()
            defer { lock.unlock() }
            return answered
        }

        /// W70 is over: end the launch's app, now or once it comes.
        func end() {
            lock.lock()
            defer { lock.unlock() }
            over = true
            app?.forceTerminate()
        }
    }

    /// W70 presses the editor button of a preview for a file on this Mac whose linked rows moved three rows down.
    func pressesTheEditorButton() {
        // Value: protects=issue 173: a press on a Code preview's editor button starts that running editor's own launcher
        //   (inside its bundle) with the absolute path of the file on this Mac and the line its linked rows moved to; a
        //   launcher that fails makes the Status bar say that the editor did not open;
        //   fails_when=the press starts nothing, a launcher outside the editor's bundle (a lookup on PATH), the link's own
        //   line instead of the moved one, a relative or unresolved path, or says nothing when the launcher fails;
        //   why_new=U480 to U482 hold the rules alone, W58 compares two empty lists where no editor runs, and the cases
        //   that open a file (W62, W65, W67, W68) put a recorder in the launcher's place, as the whole check does;
        //   seam=a stand-in app with Devin Desktop's bundle id, started by the check (its launcher writes its arguments
        //   down); the HUD's own CodePreviews.startEditor put back for the case (hudStartsEditor); local.tsv names a copy
        //   of the kept Board.tsx with three rows added at its top; the button's own press (performClick); the Status
        //   bar's line read from the HUD;
        //   no_claim=a real editor opening the file, a click of the real pointer, and the buttons of other running
        //   editors (the press goes to the stand-in's, and only the stand-in is ended);
        //   detail=a press on a Code preview's editor button, with a stand-in editor the check makes and starts (an app
        //   with Devin Desktop's bundle id whose launcher writes down its arguments) and `local.tsv` naming a copy of
        //   the kept Board.tsx with three rows added at its top: the launcher inside the app's bundle gets `--goto <the
        //   absolute file>:292:1` (line 289, three rows lower)
        report.test("W70", "a press on a Code preview's editor button starts that editor's launcher with the file on this Mac and the matched line, and a launcher that fails is named on the Status bar") { expect in
            // Arrange: no app with that bundle id runs yet; then the stand-in does
            let bundleID = "com.exafunction.windsurf"
            guard !NSWorkspace.shared.runningApplications.contains(where: { $0.bundleIdentifier == bundleID }) else {
                expect.isTrue(false, found: StandInError.alreadyRunning.description, expected: "the stand-in alone with that bundle id")
                return
            }
            let made = makeStandInEditor()
            guard case .success(let bundle) = made else {
                if case .failure(let why) = made { expect.isTrue(false, found: "the stand-in editor: \(why)", expected: "a stand-in editor") }
                return
            }
            let configuration = NSWorkspace.OpenConfiguration()
            configuration.activates = false
            configuration.addsToRecentItems = false
            let launch = StandInLaunch()
            NSWorkspace.shared.openApplication(at: bundle, configuration: configuration) { app, _ in launch.arrived(app) }
            // The stand-in is the app of that bundle id whose bundle is the one made here: a real Devin Desktop that
            // starts meanwhile is neither waited for nor ended
            let standIn = {
                NSWorkspace.shared.runningApplications.first {
                    $0.bundleIdentifier == bundleID
                        && $0.bundleURL?.resolvingSymlinksInPath().path == bundle.resolvingSymlinksInPath().path
                }
            }
            let started = reach(within: 10) { standIn() != nil }
            let folder = scratch + "/stand-in-editor"
            let table = "\(explainDir)/code/local.tsv"
            let copy = "\(folder)/Board-moved.tsx"
            let recorder = previews.startEditor
            defer {
                previews.startEditor = recorder
                // A stand-in that did not start in time may still start: its launch's answer is waited for (30 s at
                // most), so the app it gives is ended too
                if !started { reach(within: 30) { launch.hasAnswered } }
                launch.end()
                standIn()?.forceTerminate()
                try? FileManager.default.removeItem(atPath: table)
                startOver()
            }
            guard started else {
                expect.isTrue(false, found: "the stand-in editor: \(StandInError.notStarted)", expected: "a stand-in editor")
                return
            }
            startOver()
            // The check's recorder starts nothing (hold): the presses below go through the HUD's own launcher
            if let hudStartsEditor { previews.startEditor = hudStartsEditor }
            _ = showPage(1)
            let kept = (try? String(contentsOfFile: "\(codeFilesDir)/0001.txt", encoding: .utf8)) ?? ""
            try? ("// one\n// two\n// three\n" + kept).write(toFile: copy, atomically: true, encoding: .utf8)
            let resolved = URL(fileURLWithPath: copy).resolvingSymlinksInPath().path
            let key = "acme/shop@\(Fixture.commit):src/board/Board.tsx"
            try? "\(key)\t\(copy)\n".write(toFile: table, atomically: true, encoding: .utf8)
            let arguments = "\(folder)/arguments", fails = "\(folder)/fails"
            try? FileManager.default.removeItem(atPath: arguments)

            // Act: the press on the stand-in's button, with a launcher that succeeds (another supported editor that
            // runs has a button of its own, which is left alone)
            let panel = hover(Fixture.board)
            let buttons = panel?.editorButtons.arrangedSubviews.compactMap { $0 as? NSButton } ?? []
            let devin = buttons.first { $0.toolTip == "Devin Desktop で開く" }
            devin?.performClick(nil)
            let launched = reach(within: 5) { FileManager.default.fileExists(atPath: arguments) }
            let got = (try? String(contentsOfFile: arguments, encoding: .utf8))?.split(separator: "\n").map(String.init) ?? []
            // Act: the press again, with a launcher that ends with 1
            try? FileManager.default.removeItem(atPath: arguments)
            FileManager.default.createFile(atPath: fails, contents: Data())
            devin?.performClick(nil)
            let failed = reach(within: 5) { FileManager.default.fileExists(atPath: arguments) }
            let said = reach(within: 5) {
                self.hud.refresh()
                return self.hud.sentenceLabel.stringValue.contains("Devin Desktop で開けませんでした")
            }

            // Assert
            expect.isTrue(devin != nil, found: "the preview's editor buttons: \(buttons.compactMap(\.toolTip))",
                          expected: "one of them Devin Desktop で開く")
            expect.equal(launched, true, "the launcher inside the editor's bundle ran at the press")
            expect.equal(got, ["--goto", "\(resolved):292:1"], "its arguments: the absolute file and the linked row 289, three rows lower")
            expect.equal(failed, true, "the launcher ran at the second press")
            expect.equal(said, true, "the Status bar said Devin Desktop で開けませんでした once the launcher ended with 1")
        }
    }
}
