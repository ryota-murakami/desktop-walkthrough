// The Mirror's page: the web view that draws the Session's conversation the way Claude Code's
// terminal draws it. The drawing itself is `packages/mirror` (one HTML file); this file hosts it
// and hands it what the Bridge wrote. The page only shows: the Input box is the HUD's own
// (InputBox.swift). The documents and the page's one message are described in `packages/protocol`.
import AppKit
import WebKit

/// Folder of the Mirror's page; `dw` copies the skill's `packages/mirror/dist/index.html` into it
/// before the HUD starts, so the HUD and its page are of one version.
let mirrorPageDir = "\(stateDir)/mirror"
let mirrorPagePath = "\(mirrorPageDir)/index.html"
/// The Transcript (the conversation as Rows), by the Bridge. Absent with a Bridge that does not
/// write it yet: the Mirror then shows the older feed.
let mirrorTranscriptPath = "\(bridgeDir)/mirror-transcript.json"
/// What changes while a turn runs (spinner, figures, hint), by the Bridge.
let mirrorLivePath = "\(bridgeDir)/mirror-live.json"
/// The id of the Session the walkthrough belongs to, by `dw`: only that Session's Bridge writes.
let mirrorOwnerPath = "\(bridgeDir)/owner"

/// Web view of the Mirror: its first click acts even when the Mirror is not the key window.
final class MirrorWebView: WKWebView {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

/// The Mirror's page and its door.
///
/// Why it exists: the conversation is drawn by a web page so that its look lives in one place (the
/// workspace's TypeScript, checked in CI). A page in a web view may not read files, so this class reads
/// what the Bridge wrote and calls `window.dwMirror` with it, and hears the page say that it is ready.
/// Created and owned by {@link HUD}; {@link HUD.reloadFeed} calls {@link MirrorPage.refresh}.
final class MirrorPage: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
    let webView: MirrorWebView
    /// True once the page was asked to load.
    private var isLoading = false
    /// Modification time of the page file that was loaded: a file with another time is loaded anew.
    private var pageStamp: Date?
    /// True once the loaded page said it takes documents.
    private(set) var isReady = false
    /// Modification times of the documents last handed over: each goes to the page only when it changed.
    private var transcriptStamp: Date?
    private var liveStamp: Date?
    var onAnswer: (([String: Any]) -> Void)?
    private var sentAnswers: Data?

    /// Echo each send immediately. WebKit receives the latest document again after a reload.
    func updateAnswers(_ data: Data) {
        guard isReady, data != sentAnswers, let json = String(data: data, encoding: .utf8) else { return }
        sentAnswers = data
        webView.evaluateJavaScript("window.dwMirror?.receiveAnswers?.(\(json))") { [weak self] result, _ in
            if result as? Bool != true, self?.sentAnswers == data { self?.sentAnswers = nil }
        }
    }
    /// The zoom last given to the page.
    private var zoomSent: CGFloat = 0
    /// The Session of the Transcript on file, read again when the file changes.
    private var transcriptSession: String?
    private var transcriptSessionStamp: Date?

    private static let externalSchemes: Set<String> = ["http", "https", "phpstorm", "jetbrains", "vscode", "cursor"]

    override init() {
        let config = WKWebViewConfiguration()
        // The page is local and self-contained: nothing is kept between launches
        config.websiteDataStore = .nonPersistent()
        webView = MirrorWebView(frame: .zero, configuration: config)
        super.init()
    }

    /// Only hand over the Transcript and live state when the Transcript belongs to this Session.
    private var hasCurrentTranscript: Bool {
        let modified = mtime(mirrorTranscriptPath)
        if modified != transcriptSessionStamp {
            transcriptSessionStamp = modified
            transcriptSession = Self.sessionOfTranscript()
        }
        let owner = (try? String(contentsOfFile: mirrorOwnerPath, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines)
        return transcriptSession != nil && transcriptSession == owner
    }

    /// The `sessionId` the Transcript on file opens with. The Bridge writes it before the rows, so the
    /// start of the file is enough: the rows may be hundreds of kilobytes.
    private static func sessionOfTranscript() -> String? {
        guard let handle = FileHandle(forReadingAtPath: mirrorTranscriptPath) else { return nil }
        defer { try? handle.close() }
        return MirrorTranscriptHeader.sessionId(from: handle.readData(ofLength: 512))
    }

    /// Wire the web view. Called once by the HUD while it builds the Mirror.
    func attach() {
        webView.navigationDelegate = self
        webView.configuration.userContentController.add(self, name: "dw")
        // The panel draws the background: the page stays see-through over it
        if webView.responds(to: Selector(("_setDrawsBackground:"))) { webView.setValue(false, forKey: "drawsBackground") }
    }

    /// Load the page once it is there, and again when the file on disk is another one.
    private func load() {
        guard exists(mirrorPagePath) else { return }
        let modified = mtime(mirrorPagePath)
        // Loaded already, and the file is the one that was loaded. A newer file (the skill was updated
        // while the HUD runs, and `dw` copied its page) is loaded in its place
        if isLoading, modified == pageStamp { return }
        isLoading = true
        isReady = false
        pageStamp = modified
        webView.loadFileURL(URL(fileURLWithPath: mirrorPagePath), allowingReadAccessTo: URL(fileURLWithPath: mirrorPageDir, isDirectory: true))
    }

    /// Hand the page what changed since the last call: the zoom, the Transcript, the live state.
    ///
    /// @param zoom - The Mirror's text size, as a factor of the page's base size.
    /// @param localPromptOwner - Owner timestamp of the HUD's local Prompts, if any.
    /// @returns Whether the page should take the feed's place.
    func refresh(zoom: CGFloat, localPromptOwner: Date?) -> Bool {
        guard exists(mirrorPagePath), let owner = mtime(mirrorOwnerPath) else { return false }
        let current = hasCurrentTranscript
        // Discard an old Transcript when the next Session is still waiting for its own.
        // A matching replacement can be handed to the existing page without a navigation.
        if !current && transcriptStamp != nil {
            isLoading = false
            transcriptStamp = nil
        }
        // Warm up WebKit while the feed is visible, even if the first Bridge write is late.
        load()
        guard isReady else { return current }
        if zoom != zoomSent {
            zoomSent = zoom
            // The page's text size is one variable; 13 px is its size at zoom 1, the Mirror's base
            webView.evaluateJavaScript("document.documentElement.style.setProperty('--mirror-font-size', '\(13 * zoom)px')")
        }
        if current {
            hand(mirrorTranscriptPath, to: "receiveTranscript", stamp: &transcriptStamp)
            hand(mirrorLivePath, to: "receiveLive", stamp: &liveStamp)
        }
        // Show the page's waiting line on a fresh start so WebKit can paint the first send
        // immediately. A populated feed stays readable until then.
        return current || localPromptOwner == owner || !exists(feedPath)
    }

    /// Give one document to the page when its file changed. The file is JSON, which is a JavaScript
    /// expression as it stands; a file caught half-written parses to nothing and is tried again.
    private func hand(_ path: String, to receiver: String, stamp: inout Date?) {
        let modified = mtime(path)
        guard modified != stamp, let data = FileManager.default.contents(atPath: path),
              (try? JSONSerialization.jsonObject(with: data)) != nil, let json = String(data: data, encoding: .utf8) else { return }
        stamp = modified
        webView.evaluateJavaScript("window.dwMirror && window.dwMirror.\(receiver)(\(json))")
    }

    /// The page is a local file; a clicked link to anything else opens in the app that handles it.
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        if url.scheme == "about" || (url.isFileURL && url.path.hasPrefix(mirrorPageDir)) { decisionHandler(.allow); return }
        if navigationAction.navigationType == .linkActivated, let scheme = url.scheme, Self.externalSchemes.contains(scheme) {
            NSWorkspace.shared.open(url)
        }
        decisionHandler(.cancel)
    }

    /// The page crashed or was reloaded: it gets everything again once it says it is ready.
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        sentAnswers = nil
        transcriptStamp = nil
        liveStamp = nil
        zoomSent = 0
    }

    /// What the page posts: that it is ready (`PageMessage` in packages/protocol).
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any] else { return }
        handlePageMessage(body)
    }

    /// Handle one decoded message from the Mirror page (`PageMessage` in packages/protocol).
    ///
    /// Separated from `userContentController(_:didReceive:)` so acting checks can deliver `"ready"`
    /// deterministically without constructing a `WKScriptMessage`.
    ///
    /// @param body - Decoded message dictionary containing `"type"` and any payload fields.
    func handlePageMessage(_ body: [String: Any]) {
        guard let type = body["type"] as? String else { return }
        // Older pages sent Draft or keyboard actions. Accept only scoped Answer messages.
        if type == "answer" { onAnswer?(body); return }
        guard type == "ready" else { return }
        isReady = true
        sentAnswers = nil
        transcriptStamp = nil
        liveStamp = nil
        zoomSent = 0
    }
}
