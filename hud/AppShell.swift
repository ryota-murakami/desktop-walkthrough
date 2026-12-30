// What the HUD has as a Mac app around its own surfaces: the main menu, whose keys work while a surface of the HUD has the
// keyboard, and the About window. The rules are plain functions (`ShellCommandRule` in HIGRules.swift).
import AppKit

/// The version of the plugin this HUD belongs to and the digest of its sources, as `dw` started it with: "0.22.50 0123456789ab".
///
/// An open session goes on with the version it began with, so two sessions can show two versions of the HUD.
private var hudVersion: [String] {
    (ProcessInfo.processInfo.environment["DW_HUD_VERSION"] ?? "").split(separator: " ").map(String.init)
}

/// Give the HUD its main menu. Nobody sees it, as the HUD is no app of the Dock: its keys are what counts.
///
/// Why it exists: AppKit sends Command-V, Command-W and the like to the item of the main menu that has the key. Called once
/// by {@link startHUD}, after the HUD is there: the items of the first menu act on it.
///
/// There is no Quit: the menu bar shows the app before the HUD, and Command-Q is meant for that one.
func installMainMenu(for hud: HUD) {
    let main = NSMenu()
    let app = NSMenu(title: "HUD")
    let own = [
        app.addItem(withTitle: "Settings card…", action: #selector(HUD.openSettings), keyEquivalent: ","),
        app.addItem(withTitle: "閉じる", action: #selector(HUD.closeFrontSurface), keyEquivalent: "w"),
        app.addItem(withTitle: "HUD を隠す", action: #selector(HUD.hideByMenuKey), keyEquivalent: "h"),
    ]
    for item in own { item.target = hud }
    let edit = NSMenu(title: "Edit")
    edit.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
    let redo = edit.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "z")
    redo.keyEquivalentModifierMask = [.command, .shift]
    edit.addItem(.separator())
    edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
    edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
    for menu in [app, edit] {
        let item = NSMenuItem()
        item.submenu = menu
        main.addItem(item)
    }
    NSApp.mainMenu = main
}

extension HUD: NSMenuItemValidation {
    /// Whether an item of the main menu does something now. Called by AppKit before a key acts: without a use it beeps.
    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        switch item.action {
        case #selector(closeFrontSurface): surfaceToClose != nil
        case #selector(hideByMenuKey): canHideByMenuKey
        default: true
        }
    }

    /// Open the settings card, in sight. Pressed again it stays open, as a settings window does.
    /// Called by Command-Comma and by the menu bar item.
    @objc func openSettings() {
        if hudHidden { toggleHidden() }
        if !settingsCard.isOpen { toggleSettings() }
    }

    /// The surface that Command-W closes now ({@link ShellCommandRule.surfaceToClose}).
    private var surfaceToClose: ShellCommandRule.Surface? {
        ShellCommandRule.surfaceToClose(aboutHasKeyboard: aboutWindow?.isKeyWindow == true, settingsOpen: settingsCard.isOpen,
                                        questionHasKeyboard: side.field.hasKeyboard, mirrorHasKeyboard: mirrorIsKey())
    }

    /// Close the surface in front, as its own close button does. What was typed stays. Called by Command-W.
    @objc func closeFrontSurface() {
        switch surfaceToClose {
        case .about: aboutWindow?.performClose(nil)
        case .settings: settingsCard.dismiss()
        case .questionField: side.field.close(keepsText: true)
        case .mirror:
            closeMirror()
            returnMirrorFocus()
        case nil: break
        }
    }

    private var canHideByMenuKey: Bool {
        ShellCommandRule.canHide(hudHidden: hudHidden, hasToggleKey: Shortcut(packed: settings.value("hud.toggleKey")) != nil,
                                 hasMenuBarItem: settings.isOn("bar.menuBarItem"))
    }

    /// Hide the HUD, as its own shortcut does. Called by Command-H.
    @objc func hideByMenuKey() {
        if canHideByMenuKey { toggleHidden() }
    }

    // MARK: About

    /// The standard About window while it is on the screen: the one window of the HUD with a title bar.
    var aboutWindow: NSWindow? { NSApp.windows.first { $0.isVisible && $0.styleMask.contains(.titled) } }

    /// Show the standard About window, with the version of the plugin and the digest of this HUD's sources.
    ///
    /// Why it exists: after an update an open session goes on with its older HUD, and nothing on the screen said which one it
    /// is. The window opens over the others and takes no keyboard, like every surface of the HUD: the agent may be at work in
    /// the app in front. Called by the settings card and by the menu bar item.
    @objc func showAbout() {
        // Asked for again, it comes forward: the app before it is still the one to go back to
        if let shown = aboutWindow { return shown.orderFrontRegardless() }
        let wasInFront = NSApp.isActive
        var options: [NSApplication.AboutPanelOptionKey: Any] = [.credits: Self.aboutCredits]
        if let version = hudVersion.first { options[.applicationVersion] = version }
        if hudVersion.count > 1 { options[.version] = hudVersion[1] }
        NSApp.orderFrontStandardAboutPanel(options: options)
        guard let window = aboutWindow else { return }
        window.level = .statusBar
        window.hidesOnDeactivate = false
        window.orderFrontRegardless()
        aboutClosing = NotificationCenter.default.addObserver(forName: NSWindow.willCloseNotification, object: window, queue: .main) { [weak self] _ in
            self?.aboutClosing = nil
            // Once it is gone: AppKit gives the keyboard to another surface first
            DispatchQueue.main.async { if !wasInFront { self?.giveFocusBack() } }
        }
    }

    /// Take the About window away with the other surfaces. Called by {@link HUD.toggleHidden}.
    func closeAbout() {
        guard let window = aboutWindow else { return }
        let hadKeyboard = window.isKeyWindow
        window.close()
        if hadKeyboard { giveFocusBack() }
    }

    /// Give the keyboard back after a press on a notification of the HUD, unless the HUD was in front before it.
    ///
    /// Why it exists: macOS hands the press over first and brings the HUD to the front a moment later. Called for a press on
    /// the notification itself; one on its buttons leaves the app in front alone.
    func giveFocusBackAfterNotification() {
        guard !NSApp.isActive else { return }
        var watch: NSObjectProtocol?
        func end() {
            watch.map(NotificationCenter.default.removeObserver)
            watch = nil
        }
        watch = NotificationCenter.default.addObserver(forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            end()
            DispatchQueue.main.async { self?.giveFocusBack() }
        }
        // The user may come to the HUD by themselves later: that is none of this press
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { end() }
    }

    /// Give the keyboard to the app the user came from. An app that comes to the front hands it to one of its windows, so the
    /// Mirror can have it though nobody clicked there.
    private func giveFocusBack() {
        guard NSApp.isActive else { return }
        if mirrorIsKey() { return returnMirrorFocus() }
        guard let app = currentOtherApp() else { return }
        NSApp.yieldActivation(to: app)
        app.activate()
    }

    private static var aboutCredits: NSAttributedString {
        let centered = NSMutableParagraphStyle()
        centered.alignment = .center
        let page = "https://github.com/ryota-murakami/desktop-walkthrough"
        return NSAttributedString(string: "desktop-walkthrough", attributes: [
            .link: page, .font: NSFont.systemFont(ofSize: NSFont.smallSystemFontSize), .paragraphStyle: centered,
        ])
    }
}
