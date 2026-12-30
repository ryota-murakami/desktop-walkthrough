// The Note's switch for one walkthrough (issue 354): the user's 出す to `dw ask --note`, and the news of a switch they moved while
// the agent was idle.
import AppKit

/// What the HUD keeps of the Note's switch beside its value.
///
/// Why it exists: a walkthrough about code may need more words than Annotations hold, and the user says so once, on a Dialog.
/// The switch in the settings then shows what is true, and goes back by itself: the next walkthrough, about something else,
/// begins without Notes. Held by the HUD as {@link HUD.noteGrant}.
struct NoteGrant {
    /// True while the HUD itself moves the switch: that is no press of the user's.
    var isMoving = false
    /// When the user switched the Note on, until the agent knows it; nil while there is nothing to tell. The press and not
    /// the state: a HUD that starts anew, or a 出す on the Dialog, tells nothing twice.
    var pressedOn: (at: Date, clock: TimeInterval)?
}

/// When the agent hears by a message that the user switched the Note on.
enum NoteNewsRule {
    /// Seconds the switch has to stay on: a press that is taken back at once is no news.
    static let settle: TimeInterval = 1

    /// Whether `dw` has told the agent of the press: its line is younger and says ON.
    ///
    /// @param told - The text of {@link surfacesToldPath}, nil without one.
    /// @param toldAt - When `dw` wrote it.
    static func isKnown(pressedAt: Date, told: String?, toldAt: Date?) -> Bool {
        guard let told, let toldAt else { return false }
        return toldAt > pressedAt && told.contains("Note ON")
    }

    static let message = "[HUD] Settings card の「Note」を ON にしました。いま説明している物の横にも出してください"
}

extension HUD {
    /// 出す was pressed: switch the Note on until the walkthrough ends. Called by {@link HUD.answerDialog}.
    ///
    /// @param walkthrough - The one that asked, as {@link walkthroughPath} named it then.
    /// @returns True when the Note is on now, also when it was before; false when it could not be switched on: the press
    ///   is then no answer.
    func grantNote(in walkthrough: String) -> Bool {
        // On already by the user's own hand, or by a yes in this walkthrough. One of an earlier walkthrough that could not
        // be taken back is none: dw does not count it
        if settings.isOn("note.on"), !settings.isOn("note.granted") || isNoteGrantOfThisWalkthrough() { return true }
        // The file first: without it the grant would be over at the next look
        guard !walkthrough.isEmpty,
              (try? walkthrough.write(toFile: noteGrantPath, atomically: true, encoding: .utf8)) != nil else { return false }
        return moveNoteSwitch(granted: true)
    }

    /// Move the switch and what says why it is on, with one write: a HUD that ends between two would leave the Note on for good.
    @discardableResult
    private func moveNoteSwitch(granted: Bool) -> Bool {
        noteGrant.isMoving = true
        defer { noteGrant.isMoving = false }
        return settings.setTogether(["note.granted": granted ? 1 : 0, "note.on": granted ? 1 : 0])
    }

    /// The grant is over, and the switch goes back: the walkthrough ended, or the answer could not be written.
    func endNoteGrant() {
        guard settings.isOn("note.granted"), moveNoteSwitch(granted: false) else { return }
        try? FileManager.default.removeItem(atPath: noteGrantPath)
    }

    /// The user moved the switch: it stays where they put it, also after this walkthrough. Called by {@link HUD.applySetting}.
    func noteSwitchedByUser() {
        if settings.isOn("note.granted") {
            settings.set("note.granted", 0)
            try? FileManager.default.removeItem(atPath: noteGrantPath)
        }
        noteGrant.pressedOn = settings.isOn("note.on") ? (Date(), actingClock()) : nil
    }

    /// Put the switch back once the walkthrough of the grant is over, and tell an idle agent that the user switched the
    /// Note on: no `dw` of its own would say it before its next turn. Called on every refresh tick.
    func followNoteGrant() {
        // Compared and not only looked for: a file that could not be removed names the walkthrough that is over
        if settings.isOn("note.granted"), !isNoteGrantOfThisWalkthrough() { endNoteGrant() }
        guard let pressed = noteGrant.pressedOn else { return }
        // A working agent hears it from its next dw. Without a Bridge or a walkthrough nobody would take the message
        guard modBusy == false, exists(walkthroughPath), !isStopOn(),
              actingClock() - pressed.clock >= NoteNewsRule.settle else { return }
        let told = try? String(contentsOfFile: surfacesToldPath, encoding: .utf8)
        guard !NoteNewsRule.isKnown(pressedAt: pressed.at, told: told, toldAt: mtime(surfacesToldPath)) else {
            noteGrant.pressedOn = nil
            return
        }
        // As a press on a feedback button goes: the Bridge drops it during Stop
        let sentAt = Date()
        guard let lineEnd = appendedLineEnd(inboxPath, ["text": NoteNewsRule.message, "card": true]) else { return }
        noteGrant.pressedOn = nil
        rememberSent("Note", inboxText: NoteNewsRule.message, inboxEnd: lineEnd, at: sentAt)
    }

    private func isNoteGrantOfThisWalkthrough() -> Bool {
        guard let granted = try? String(contentsOfFile: noteGrantPath, encoding: .utf8) else { return false }
        return granted == (try? String(contentsOfFile: walkthroughPath, encoding: .utf8))
    }
}
