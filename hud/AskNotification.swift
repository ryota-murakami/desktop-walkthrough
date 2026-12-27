// System notification delivery for an out-of-sight or long-unanswered Prompt card (issue #2).
// In StatusHUD.app, once the user allowed it, a notification has the buttons of its card and goes when the card closes
// (UNUserNotificationCenter). Until then, and for a HUD that runs outside its app, `/usr/bin/osascript` shows one without
// buttons (calling `UNUserNotificationCenter.current()` outside an app throws an uncaught Objective-C
// NSInternalInconsistencyException and crashes the process).
import AppKit
import UserNotifications

/// Data needed to deliver one system notification for an open Prompt card.
struct AskNotificationPayload: Equatable {
    let askID: String
    let title: String
    let question: String
    let okLabel: String
    let noLabel: String
    let urgency: AskNotificationRule.Urgency
}

/// Delivers at most one system notification per question and routes action clicks back to the HUD.
///
/// Why it exists: when the user is on another Space, in a full-screen app, or behind the Explainer,
/// a prompt card waits silently. Owned by {@link HUD}; called from {@link HUD.updateAsk} through
/// `HUD.deliverAskNotification` so tests can intercept deliveries without hitting Notification Center.
final class AskNotifier: NSObject, UNUserNotificationCenterDelegate {
    private static let okActionID = "dw.ask.ok"
    private static let noActionID = "dw.ask.no"

    /// Called on the main queue when the user picks an answer button on a notification ("ok" / "no").
    var onAnswer: ((_ askID: String, _ answer: String) -> Void)?
    /// Called on the main queue when the user clicks the notification body itself.
    var onReveal: ((_ askID: String) -> Void)?

    /// Nil outside an app, where asking for it would end the process.
    private let center: UNUserNotificationCenter?
    /// The questions whose notification is wanted, with their buttons: one that closes while macOS is asked for the
    /// permission is no longer among them, and gets none.
    private var categories: [String: UNNotificationCategory] = [:]

    override init() {
        let backend = AskNotificationRule.backend(
            bundleIdentifier: Bundle.main.bundleIdentifier,
            bundlePathExtension: Bundle.main.bundleURL.pathExtension
        )
        center = backend == .userNotifications ? .current() : nil
        super.init()
        guard let center else { return }
        // macOS allows no notification to an app it does not know, and nobody has opened this one in the Finder
        LSRegisterURL(Bundle.main.bundleURL as CFURL, true)
        center.delegate = self
        // Those of a HUD that could not take them away itself: their questions are gone
        center.removeAllDeliveredNotifications()
    }

    /// Send one notification for `payload`, with buttons when the user allowed the HUD to show notifications.
    func deliver(_ payload: AskNotificationPayload) {
        guard let center else { return deliverViaOsascript(payload) }
        categories[payload.askID] = Self.category(for: payload)
        center.getNotificationSettings { [weak self] current in
            let permission: AskNotificationRule.Permission = switch current.authorizationStatus {
            case .authorized, .provisional: .allowed
            case .notDetermined: .notAsked
            default: .refused
            }
            // Hop back to the main queue: UNUserNotificationCenter invokes its handlers off-main
            DispatchQueue.main.async { self?.deliver(payload, through: center, permission: permission) }
        }
    }

    private func deliver(_ payload: AskNotificationPayload, through center: UNUserNotificationCenter, permission: AskNotificationRule.Permission) {
        // Answered or replaced meanwhile
        guard categories[payload.askID] != nil else { return }
        switch AskNotificationRule.delivery(permission: permission) {
        case .withButtons: deliverWithButtons(payload, through: center)
        case .plain: deliverViaOsascript(payload)
        case .plainAndAsk:
            // This one is shown at once: the answer to macOS counts from the next question on
            deliverViaOsascript(payload)
            center.requestAuthorization(options: [.alert]) { _, _ in }
        }
    }

    /// Withdraw any pending or delivered notification for `askID` once the question closes.
    func cancel(askID: String) {
        guard let center, categories.removeValue(forKey: askID) != nil else { return }
        let identifier = Self.identifier(for: askID)
        center.removePendingNotificationRequests(withIdentifiers: [identifier])
        center.removeDeliveredNotifications(withIdentifiers: [identifier])
    }

    /// Withdraw all of them. Called when the HUD quits: a press on one that stays would start a HUD without a walkthrough.
    func withdrawAll() {
        categories = [:]
        center?.removeAllPendingNotificationRequests()
        center?.removeAllDeliveredNotifications()
    }

    private static func identifier(for askID: String) -> String { "dw.ask.\(askID)" }

    // MARK: UNUserNotificationCenter (only in StatusHUD.app)

    private static func category(for payload: AskNotificationPayload) -> UNNotificationCategory {
        let ok = UNNotificationAction(identifier: okActionID, title: payload.okLabel, options: [])
        let no = UNNotificationAction(identifier: noActionID, title: payload.noLabel, options: [])
        return UNNotificationCategory(identifier: identifier(for: payload.askID), actions: payload.noLabel.isEmpty ? [ok] : [ok, no],
                                      intentIdentifiers: [], options: [])
    }

    private func deliverWithButtons(_ payload: AskNotificationPayload, through center: UNUserNotificationCenter) {
        // The whole set: one that is left out takes the buttons off its notification
        center.setNotificationCategories(Set(categories.values))
        let content = UNMutableNotificationContent()
        content.title = payload.title
        content.body = payload.question
        content.categoryIdentifier = Self.identifier(for: payload.askID)
        content.userInfo = ["askID": payload.askID]
        content.interruptionLevel = payload.urgency == .timeSensitive ? .timeSensitive : .active
        center.add(UNNotificationRequest(identifier: content.categoryIdentifier, content: content, trigger: nil))
    }

    // MARK: Without buttons

    /// Post a macOS notification via `/usr/bin/osascript` using argv parameters (never string interpolation).
    private func deliverViaOsascript(_ payload: AskNotificationPayload) {
        let subtitle = payload.noLabel.isEmpty ? payload.okLabel : "「\(payload.okLabel)」／「\(payload.noLabel)」"
        let script = """
        on run argv
            display notification (item 1 of argv) with title (item 2 of argv) subtitle (item 3 of argv)
        end run
        """
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
        // "--" stops osascript option parsing so a leading "-" in payload.question is never treated as a flag
        process.arguments = AskNotificationRule.osascriptArguments(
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

    // MARK: UNUserNotificationCenterDelegate

    func userNotificationCenter(_ center: UNUserNotificationCenter,
                                willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter,
                                didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        let askID = (response.notification.request.content.userInfo["askID"] as? String) ?? ""
        DispatchQueue.main.async { [weak self] in
            switch response.actionIdentifier {
            case Self.okActionID:
                self?.onAnswer?(askID, "ok")
            case Self.noActionID:
                self?.onAnswer?(askID, "no")
            case UNNotificationDefaultActionIdentifier:
                self?.onReveal?(askID)
            default:
                break
            }
        }
        completionHandler()
    }
}
