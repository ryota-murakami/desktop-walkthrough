// System notification delivery for an out-of-sight or long-unanswered Dialog (issue #2).
// In StatusHUD.app, once the user allowed it, a notification has the buttons of its Dialog and goes when the Dialog closes
// (UNUserNotificationCenter). Until then, and for a HUD that runs outside its app, `/usr/bin/osascript` shows one without
// buttons (calling `UNUserNotificationCenter.current()` outside an app throws an uncaught Objective-C
// NSInternalInconsistencyException and crashes the process).
import AppKit
import UserNotifications

/// Data needed to deliver one system notification for an open Dialog.
struct DialogNotificationPayload: Equatable {
    let dialogID: String
    let title: String
    let question: String
    let okLabel: String
    let noLabel: String
    let urgency: DialogNotificationRule.Urgency
}

/// What the HUD asks of macOS for a notification.
///
/// Why it exists: Notification Center answers only an app that the user allowed, so the acting check gives {@link DialogNotifier}
/// a stand-in. {@link SystemNotifications} is the real one.
protocol NotificationDelivery: AnyObject {
    /// Hand over what macOS says of the HUD's permission, on the main queue.
    func permission(_ answer: @escaping (DialogNotificationRule.Permission) -> Void)
    /// Have macOS ask the user for the permission.
    func askForPermission()
    /// Show a notification with the buttons of its Dialog. `open` are all Dialogs whose notification can be on the screen.
    func show(_ payload: DialogNotificationPayload, open: [DialogNotificationPayload])
    /// Take the notifications of these Dialogs away.
    func withdraw(askIDs: [String])
}

/// Delivers at most one system notification per question and routes action clicks back to the HUD.
///
/// Why it exists: when the user is on another Space, in a full-screen app, or behind the Explainer,
/// a Dialog waits silently. Owned by {@link HUD}; called from {@link HUD.updateDialog} through
/// `HUD.deliverDialogNotification` so tests can intercept deliveries without hitting Notification Center.
final class DialogNotifier {
    /// Called on the main queue when the user picks an answer button on a notification ("ok" / "no").
    var onAnswer: ((_ dialogID: String, _ answer: String) -> Void)?
    /// Called on the main queue when the user clicks the notification body itself.
    var onReveal: ((_ dialogID: String) -> Void)?

    /// Nil outside an app.
    private let system: NotificationDelivery?
    /// Shows a notification without buttons.
    private let showPlain: (DialogNotificationPayload) -> Void
    /// The Dialogs whose notification is wanted: one that closes while macOS is asked for the permission gets none.
    private var open: [String: DialogNotificationPayload] = [:]

    /// @param system - The way to Notification Center, nil for a HUD outside its app.
    /// @param showPlain - The way without buttons.
    init(system: NotificationDelivery?, showPlain: @escaping (DialogNotificationPayload) -> Void) {
        self.system = system
        self.showPlain = showPlain
    }

    /// The HUD's own, with Notification Center when it runs in its app.
    convenience init() {
        let backend = DialogNotificationRule.backend(
            bundleIdentifier: Bundle.main.bundleIdentifier,
            bundlePathExtension: Bundle.main.bundleURL.pathExtension
        )
        let system = backend == .userNotifications ? SystemNotifications() : nil
        self.init(system: system, showPlain: Self.showViaOsascript)
        system?.onPress = { [weak self] dialogID, press in
            switch press {
            case .ok: self?.onAnswer?(dialogID, "ok")
            case .no: self?.onAnswer?(dialogID, "no")
            case .body: self?.onReveal?(dialogID)
            }
        }
    }

    /// Send one notification for `payload`, with buttons when the user allowed the HUD to show notifications.
    func deliver(_ payload: DialogNotificationPayload) {
        guard let system else { return showPlain(payload) }
        open[payload.dialogID] = payload
        system.permission { [weak self] permission in
            // Not one that was answered or replaced meanwhile
            guard let self, self.open[payload.dialogID] != nil else { return }
            switch DialogNotificationRule.delivery(permission: permission) {
            case .withButtons: system.show(payload, open: Array(self.open.values))
            case .plain: self.showPlain(payload)
            case .plainAndAsk:
                // This one is shown at once: the answer to macOS counts from the next question on
                self.showPlain(payload)
                system.askForPermission()
            }
        }
    }

    /// Withdraw any pending or delivered notification for `dialogID` once the question closes.
    func cancel(dialogID: String) {
        guard open.removeValue(forKey: dialogID) != nil else { return }
        system?.withdraw(askIDs: [dialogID])
    }

    /// Withdraw all of them. Called when the HUD quits: a press on one that stays would start a HUD without a walkthrough.
    func withdrawAll() {
        system?.withdraw(askIDs: Array(open.keys))
        open = [:]
    }

    /// Post a macOS notification via `/usr/bin/osascript` using argv parameters (never string interpolation).
    private static func showViaOsascript(_ payload: DialogNotificationPayload) {
        let subtitle = payload.noLabel.isEmpty ? payload.okLabel : "「\(payload.okLabel)」／「\(payload.noLabel)」"
        let script = """
        on run argv
            display notification (item 1 of argv) with title (item 2 of argv) subtitle (item 3 of argv)
        end run
        """
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
        // "--" stops osascript option parsing so a leading "-" in payload.question is never treated as a flag
        process.arguments = DialogNotificationRule.osascriptArguments(
            script: script,
            question: payload.question,
            title: payload.title,
            subtitle: subtitle
        )
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        // Launch asynchronously so Notification Center never blocks the HUD main run loop
        try? process.run()
    }
}

/// Notification Center for a HUD that runs in StatusHUD.app.
///
/// Why it exists: only here does the HUD touch `UNUserNotificationCenter`, which ends a process outside an app. Two HUDs with
/// a state folder each, the user's and one that is tried out, are one app to macOS, so every notification carries the folder
/// of its HUD. Made by {@link DialogNotifier}.
final class SystemNotifications: NSObject, NotificationDelivery, UNUserNotificationCenterDelegate {
    /// Where the user pressed a notification.
    enum Press { case ok, no, body }

    private static let okActionID = "dw.ask.ok"
    private static let noActionID = "dw.ask.no"

    /// Called on the main queue with the Dialog and the place of a press.
    var onPress: ((_ dialogID: String, _ press: Press) -> Void)?
    private let center = UNUserNotificationCenter.current()

    override init() {
        super.init()
        // macOS allows no notification to an app it does not know, and nobody has opened this one in the Finder
        LSRegisterURL(Bundle.main.bundleURL as CFURL, true)
        center.delegate = self
        // Those of a HUD on this state folder that could not take them away itself: their questions are gone
        let center = center
        center.getDeliveredNotifications { delivered in
            let left = delivered.filter { $0.request.content.userInfo["stateDir"] as? String == stateDir }
            center.removeDeliveredNotifications(withIdentifiers: left.map(\.request.identifier))
        }
    }

    func permission(_ answer: @escaping (DialogNotificationRule.Permission) -> Void) {
        center.getNotificationSettings { current in
            let permission: DialogNotificationRule.Permission = switch current.authorizationStatus {
            case .authorized, .provisional: .allowed
            case .notDetermined: .notAsked
            default: .refused
            }
            // Hop back to the main queue: UNUserNotificationCenter invokes its handlers off-main
            DispatchQueue.main.async { answer(permission) }
        }
    }

    func askForPermission() { center.requestAuthorization(options: [.alert]) { _, _ in } }

    func show(_ payload: DialogNotificationPayload, open: [DialogNotificationPayload]) {
        // The whole set: one that is left out takes the buttons off its notification
        center.setNotificationCategories(Set(open.map(Self.category)))
        let content = UNMutableNotificationContent()
        content.title = payload.title
        content.body = payload.question
        content.categoryIdentifier = Self.identifier(for: payload.dialogID)
        content.userInfo = ["dialogID": payload.dialogID, "stateDir": stateDir]
        content.interruptionLevel = payload.urgency == .timeSensitive ? .timeSensitive : .active
        center.add(UNNotificationRequest(identifier: content.categoryIdentifier, content: content, trigger: nil))
    }

    func withdraw(askIDs: [String]) {
        let identifiers = askIDs.map(Self.identifier)
        center.removePendingNotificationRequests(withIdentifiers: identifiers)
        center.removeDeliveredNotifications(withIdentifiers: identifiers)
    }

    private static func identifier(for dialogID: String) -> String { "dw.ask.\(dialogID)" }

    private static func category(for payload: DialogNotificationPayload) -> UNNotificationCategory {
        let ok = UNNotificationAction(identifier: okActionID, title: payload.okLabel, options: [])
        let no = UNNotificationAction(identifier: noActionID, title: payload.noLabel, options: [])
        return UNNotificationCategory(identifier: identifier(for: payload.dialogID), actions: payload.noLabel.isEmpty ? [ok] : [ok, no],
                                      intentIdentifiers: [], options: [])
    }

    // MARK: UNUserNotificationCenterDelegate

    func userNotificationCenter(_ center: UNUserNotificationCenter,
                                willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter,
                                didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        let dialogID = (response.notification.request.content.userInfo["dialogID"] as? String) ?? ""
        let press: Press? = switch response.actionIdentifier {
        case Self.okActionID: .ok
        case Self.noActionID: .no
        case UNNotificationDefaultActionIdentifier: .body
        default: nil
        }
        if let press { DispatchQueue.main.async { [weak self] in self?.onPress?(dialogID, press) } }
        completionHandler()
    }
}
