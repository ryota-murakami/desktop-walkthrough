// Menu bar extra (NSStatusItem) of the HUD: compact session state as a monochrome SF Symbol in the
// macOS menu bar, opening a standard NSMenu (never a popover) with stop, summon Mirror, settings,
// hide/show HUD, About, and quit. Strictly opt-in via the `bar.menuBarItem` setting (HIG: The menu bar).
import AppKit

/// Owns the optional `NSStatusItem` and builds its dynamic pull-down menu.
///
/// Why it exists: the floating bar can overlap the front app's menu titles or be hidden while the
/// session keeps running; a user-enabled menu bar item gives a compact OS-level state indicator and
/// command menu without forcing a popover. Created and owned by {@link HUD}; updated on every state
/// change and when `bar.menuBarItem` toggles.
final class MenuBarItemController: NSObject, NSMenuDelegate {
    private weak var hud: HUD?
    private var statusItem: NSStatusItem?
    private let menu = NSMenu()
    private var lastPresentation: MenuBarStatePresentation?
    /// The icon, while the setting has it in the menu bar.
    var button: NSView? { statusItem?.button }

    /// Connect to the owning HUD and apply the stored `bar.menuBarItem` preference.
    func attach(to hud: HUD) {
        self.hud = hud
        menu.delegate = self
        menu.autoenablesItems = false
        syncVisibility()
    }

    /// Create or remove the `NSStatusItem` to match the `bar.menuBarItem` toggle.
    func syncVisibility() {
        let enabled = settings.isOn("bar.menuBarItem")
        if enabled, statusItem == nil {
            let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
            item.menu = menu
            statusItem = item
            lastPresentation = nil
            if let hud {
                update(activity: hud.lastActivity ?? .waiting, stopped: isStopOn(), hudHidden: hudHidden)
            }
        } else if !enabled, let item = statusItem {
            NSStatusBar.system.removeStatusItem(item)
            statusItem = nil
            lastPresentation = nil
        }
    }

    /// Update the status bar button's SF Symbol and tooltip when state changes.
    func update(activity: Activity, stopped: Bool, hudHidden: Bool) {
        guard let item = statusItem, let button = item.button else { return }
        let presentation = MenuBarStateRule.presentation(activity: activity, stopped: stopped, hudHidden: hudHidden)
        guard presentation != lastPresentation else { return }
        lastPresentation = presentation
        let image = NSImage(systemSymbolName: presentation.symbol, accessibilityDescription: presentation.accessibilityDescription)?
            .withSymbolConfiguration(.init(pointSize: 14, weight: .medium))
        image?.isTemplate = true
        button.image = image
        button.uiTerm = .menuBarItem
        button.helpText = presentation.statusTitle
    }

    /// Remove the status item cleanly on HUD shutdown.
    func remove() {
        if let item = statusItem {
            NSStatusBar.system.removeStatusItem(item)
            statusItem = nil
        }
        lastPresentation = nil
    }

    // MARK: NSMenuDelegate

    /// Populate fresh state-dependent menu items each time the user opens the menu (HIG: Dynamic Menu Updates).
    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        guard let hud else { return }
        let stopped = isStopOn()
        let presentation = MenuBarStateRule.presentation(
            activity: hud.lastActivity ?? .waiting,
            stopped: stopped,
            hudHidden: hudHidden
        )

        // Compact read-only status header
        let statusRow = NSMenuItem(title: presentation.statusTitle, action: nil, keyEquivalent: "")
        statusRow.isEnabled = false
        menu.addItem(statusRow)
        menu.addItem(.separator())

        // Stop / resume action
        let stopHint = settings.isOn("stop.hotkey") ? "（\(ShortcutConflictRule.stopDisplay)）" : ""
        let stopItem = NSMenuItem(title: hud.stopPending ? NavigationRule.resendStop : "\(presentation.stopTitle)\(stopHint)", action: #selector(stopTapped), keyEquivalent: "")
        stopItem.target = self
        stopItem.isEnabled = presentation.stopEnabled
        menu.addItem(stopItem)

        // Summon conversation (Mirror) with message box focused
        let summonDisplay = Shortcut(packed: settings.value("mirror.summonKey"))?.display
        let mirrorHint = summonDisplay.map { "（\($0)）" } ?? ""
        let mirrorItem = NSMenuItem(title: "Mirror を開く\(mirrorHint)", action: #selector(openMirrorTapped), keyEquivalent: "")
        mirrorItem.target = self
        menu.addItem(mirrorItem)

        // Open settings card
        let settingsItem = NSMenuItem(title: "Settings card…", action: #selector(openSettingsTapped), keyEquivalent: "")
        settingsItem.target = self
        menu.addItem(settingsItem)

        // Show / hide all HUD surfaces
        let hideItem = NSMenuItem(title: hudHidden ? "HUD を表示" : "HUD を隠す", action: #selector(toggleHiddenTapped), keyEquivalent: "")
        hideItem.target = self
        menu.addItem(hideItem)

        menu.addItem(.separator())

        let aboutItem = NSMenuItem(title: "About window", action: #selector(aboutTapped), keyEquivalent: "")
        aboutItem.target = self
        menu.addItem(aboutItem)
        // Apart from Quit, which is pressed by mistake when it lies next to another item
        menu.addItem(.separator())

        let quitItem = NSMenuItem(title: "HUD を終了", action: #selector(quitTapped), keyEquivalent: "")
        quitItem.target = self
        menu.addItem(quitItem)
    }

    @objc private func stopTapped() { hud?.toggleStop() }
    @objc private func openMirrorTapped() { hud?.summonMirror() }
    @objc private func toggleHiddenTapped() { hud?.toggleHidden() }
    @objc private func quitTapped() { hud?.quitByUser() }

    @objc private func openSettingsTapped() { hud?.openSettings() }
    @objc private func aboutTapped() { hud?.showAbout() }
}
