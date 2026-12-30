// The listening HUD (issue 323): when the microphone is open, the button in the Status bar that shows it, the mute, and what
// the bar says when it cannot listen. The sound and the words are in Voice.swift, the rules in VoiceRules.swift.
import AppKit
import AVFoundation
import Carbon.HIToolbox

/// What the HUD keeps of listening. Owned by {@link HUD} as `listening`.
final class Listening {
    /// How far the Japanese model is: it is looked for the first time the microphone is to open.
    enum Model: Equatable { case unknown, preparing, ready, missing(String) }

    let voice: Voice
    let watch = RecordingWatch()
    /// Mute and listen again from any app; registered while a mode is chosen.
    let muteHotKey = HotKey(id: 8, keyCode: kVK_ANSI_V, modifiers: controlKey | optionKey | cmdKey)
    var isMuted = false
    /// The keys of a hold are down.
    var isHeld = false
    /// They were at the last look.
    var wasHeld = false
    var state = VoiceState.off
    var model = Model.unknown
    /// Stop was on at the last look, and the HUD was hidden.
    var wasStopped = false, wasHidden = false
    /// When another recording was last heard of: the HUD listens again a second after it.
    var recordedElsewhereAt = -Double.infinity
    /// What the bar says for a while, and since when.
    var notice: (text: String, at: TimeInterval)?
    /// The level on the button, 0 to 6; nil while nobody speaks.
    var step: Int?
    /// What was said (SpokenQuestion.swift): the words on the screen, the question that may go on, and those that were let go,
    /// oldest first, while nobody knows what they are.
    let words = SpokenQuestionPanel()
    var draft: SpokenDraft?
    var letGo: [SpokenDraft] = []
    /// `side-answer.json` and `side-spoken.json` as they were read last for them.
    var answerStamp: Date?, verdictStamp: Date?
    /// What was there as each question began that is not over yet, by its first utterance.
    var begun: [Int: SpokenBeginning] = [:]
    /// Takes a spoken question back; registered while its words are grey, a second or two.
    let escape = HotKey(id: 9, keyCode: kVK_Escape, modifiers: 0)
    /// The keys asked for.
    private var held = Set<ObjectIdentifier>()

    /// Whether the HUD asked for a key, so that the other apps do not get it.
    func holds(_ key: HotKey) -> Bool { held.contains(ObjectIdentifier(key)) }

    /// Take a key from the other apps, or give it back.
    func take(_ key: HotKey, _ wanted: Bool) {
        guard wanted != holds(key) else { return }
        if wanted { held.insert(ObjectIdentifier(key)) } else { held.remove(ObjectIdentifier(key)) }
        register(key, wanted)
    }

    // Replaced by the acting check, which has no microphone and may take no key from the desktop it runs on
    var register: (HotKey, Bool) -> Void = { $0.setEnabled($1) }
    var permission: () -> AVAuthorizationStatus = { AVCaptureDevice.authorizationStatus(for: .audio) }
    var askPermission: (@escaping () -> Void) -> Void = { done in
        AVCaptureDevice.requestAccess(for: .audio) { _ in DispatchQueue.main.async(execute: done) }
    }
    lazy var isRecordingElsewhere: () -> Bool = { [watch] in watch.isRecording }
    lazy var knowsOtherRecordings: () -> Bool = { [watch] in watch.hasLooked }
    var prepareModel: (_ onInstall: @escaping () -> Void) async throws -> Void = { onInstall in try await SpeechEar.prepare(onInstall: onInstall) }

    init(voice: Voice = Voice(source: Microphone(), makeEar: { try await SpeechEar.make() })) { self.voice = voice }
}

/// Names the app whose microphone permission counts for the HUD.
///
/// Why it exists: `dw` starts the HUD from a terminal, and macOS counts the microphone to that terminal's app. "The HUD
/// needs the microphone" would send the user to an entry that is not in the list. A private call, looked up at run time.
func appThatNeedsTheMicrophone() -> String {
    typealias Responsible = @convention(c) (pid_t) -> pid_t
    guard let symbol = dlsym(dlopen(nil, RTLD_LAZY), "responsibility_get_pid_responsible_for_pid") else { return "StatusHUD" }
    let owner = unsafeBitCast(symbol, to: Responsible.self)(getpid())
    if let name = NSRunningApplication(processIdentifier: owner)?.localizedName { return name }
    var path = [CChar](repeating: 0, count: Int(MAXPATHLEN))
    return proc_pidpath(owner, &path, UInt32(path.count)) > 0 ? (String(cString: path) as NSString).lastPathComponent : "StatusHUD"
}

/// `authorized`, `denied`, `restricted` or `notDetermined`, a tab, and the app it counts to: a line of `dw doctor`. Reads the
/// status alone: no microphone is opened and macOS asks nothing.
func microphonePermission() -> String {
    let word: String
    switch AVCaptureDevice.authorizationStatus(for: .audio) {
    case .authorized: word = "authorized"
    case .denied: word = "denied"
    case .restricted: word = "restricted"
    case .notDetermined: word = "notDetermined"
    @unknown default: word = "unknown"
    }
    return "\(word)\t\(appThatNeedsTheMicrophone())"
}

extension HUD {
    /// Wire the listening. Called once at launch; the microphone stays closed until {@link HUD.updateListening} opens it.
    func startListening() {
        listening.muteHotKey.onPress = { [weak self] in self?.toggleVoiceMute() }
        listening.escape.onPress = { [weak self] in self?.dropSpoken() }
        listening.voice.onStep = { [weak self] step in self?.followVoice(step) }
        listening.voice.onBegin = { [weak self] in self?.beginSpoken($0) }
        listening.voice.isPlaying = { [weak self] in self?.sounds.isPlaying == true }
        listening.voice.onLevel = { [weak self] level, isSpeech in self?.showVoiceLevel(level, isSpeech: isSpeech) }
        listening.voice.onFailure = { [weak self] reason in
            guard let self else { return }
            self.listening.model = .missing(reason)
            self.showVoiceNotice("声を聞けません：\(reason)")
            self.updateListening()
        }
        updateListening()
    }

    /// Whether something that explains is on the screen: a page, a Note, a Dialog, an Annotation or a Demonstration.
    private var isExplaining: Bool {
        guard !hudHidden else { return false }
        return explainer.panel.isVisible || notePanel.panel.isVisible || dialog.panel.isVisible || !annotations.written.isEmpty || demonstration != nil
    }

    /// Open or close the microphone, and show on the bar which it is. Called on every refresh tick, and right after the
    /// mute, a hold and Stop.
    func updateListening() {
        let mode = VoiceRule.mode(settings.value(VoiceRule.setting))
        listening.watch.run(mode != .off)
        // Off takes the keys' own callbacks away, so nobody would tell of their end
        if mode == .off { (listening.isMuted, listening.isHeld) = (false, false) } else if listening.isRecordingElsewhere() { listening.recordedElsewhereAt = actingClock() }
        let permission = mode == .off ? .authorized : listening.permission()
        var state = VoiceRule.state(mode: mode, isExplaining: isExplaining, isHidden: hudHidden, isHeld: listening.isHeld, isMuted: listening.isMuted,
                                    isRecordingElsewhere: actingClock() - listening.recordedElsewhereAt < 1, isStopped: isStopOn(),
                                    isAllowed: permission == .authorized || permission == .notDetermined)
        if state == .listening, !isReadyToListen(permission) { state = .resting }
        // A call may be going on: the first look at other recordings comes a moment after the setting. The keys ask all the same
        let isUnknown = state == .listening && !listening.isHeld && !listening.knowsOtherRecordings()
        if isUnknown { state = .resting }
        // The setting switched off takes back what is not let go yet, as the mute does. So does Stop, and hiding the HUD, where no
        // answer would show: each also a question that was let go. All before the microphone closes, which lets go what was said
        let isStopped = isStopOn(), hasGone = (isStopped && !listening.wasStopped) || (hudHidden && !listening.wasHidden)
        (listening.wasStopped, listening.wasHidden) = (isStopped, hudHidden)
        // What was said right before another app records may have been meant for that one. With the keys held it was meant for the HUD
        let isForAnother = listening.state == .listening && !listening.wasHeld && (state == .mutedByRecording || isUnknown)
        if hasGone { dropSpoken(alsoLetGo: true) } else if (mode == .off && listening.state != .off) || isForAnother { dropSpoken() }
        // The last word is often still in the air as the keys are let go
        let letGo = listening.state == .listening && listening.wasHeld && !listening.isHeld && !isStopped
        if state.isOpen { listening.voice.open() } else { listening.voice.close(keepsSpeech: letGo) }
        listening.wasHeld = listening.isHeld
        if !state.isOpen { listening.step = nil }
        listening.state = state
        // Grey words whose question went: the microphone was opened anew
        if listening.words.panel.isVisible && listening.draft == nil && listening.letGo.isEmpty && listening.voice.isEmpty { dropSpoken(alsoLetGo: true) }
        if listening.holds(listening.muteHotKey) != (mode != .off) {
            listening.take(listening.muteHotKey, mode != .off)
            // Held, the keys that open the Question field listen; with the setting off a long press opens it as a short one does
            side.chord.onHold = mode == .off ? nil : { [weak self] in self?.holdToSpeak(true) }
            side.chord.onHoldEnd = mode == .off ? nil : { [weak self] in self?.holdToSpeak(false) }
        }
        showVoiceButton()
    }

    /// macOS's question and the Japanese model come before the first word is heard.
    ///
    /// @returns False while one of them is still on its way; {@link HUD.updateListening} is called again when it came.
    private func isReadyToListen(_ permission: AVAuthorizationStatus) -> Bool {
        if permission == .notDetermined {
            guard !isAskingForMicrophone else { return false }
            isAskingForMicrophone = true
            listening.askPermission { [weak self] in
                self?.isAskingForMicrophone = false
                self?.updateListening()
            }
            return false
        }
        switch listening.model {
        case .ready: return true
        case .preparing, .missing: return false
        case .unknown:
            listening.model = .preparing
            Task { @MainActor [weak self, prepare = listening.prepareModel] in
                do {
                    try await prepare { self?.showVoiceNotice("日本語の音声モデルを入れています") }
                    self?.listening.model = .ready
                } catch {
                    self?.listening.model = .missing(error.localizedDescription)
                    self?.showVoiceNotice("音声モデルを入れられませんでした：\(error.localizedDescription)")
                }
                self?.updateListening()
            }
            return false
        }
    }

    /// A press on the microphone: mute or listen again, or where the permission is given.
    @objc func voiceButtonTapped() {
        guard listening.state != .notAllowed else {
            showVoiceNotice("マイクの許可が要ります：System Settings → Privacy & Security → Microphone で \(appThatNeedsTheMicrophone()) をオン")
            if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone") { NSWorkspace.shared.open(url) }
            return
        }
        // Tried again by hand: the device or the network may be back
        if case .missing = listening.model { listening.model = .unknown; return updateListening() }
        toggleVoiceMute()
    }

    /// Mute the microphone, or listen again. Mute stops the engine, so macOS takes its orange dot away.
    func toggleVoiceMute() {
        listening.isMuted.toggle()
        if listening.isMuted { dropSpoken() }
        updateListening()
        announce(listening.isMuted ? "マイクを切りました" : "声を聞きます")
    }

    /// The keys of `side.askKey` are held, or were let go.
    func holdToSpeak(_ isHeld: Bool) {
        // As the Question field does: the answer has to be seen
        if isHeld, hudHidden { toggleHidden() }
        listening.isHeld = isHeld
        updateListening()
    }

    /// Show the microphone as it is. No button while the setting is off.
    private func showVoiceButton() {
        let isShown = listening.state != .off
        if voiceButton.isHidden == isShown {
            voiceButton.isHidden = !isShown
            voiceButtonWidth?.constant = isShown ? 38 : 0
            voiceButtonGap?.constant = isShown ? -6 : 0
            // One button more or less beside the display's notch
            if !sentenceNotches().isEmpty { layoutBarForHeight() }
        }
        guard isShown else { return }
        let look: (symbol: String, tint: NSColor?, tip: String)
        switch listening.state {
        case .listening: look = ("microphone", nil, listening.state.tip)
        case .resting, .off:
            if case .missing(let reason) = listening.model { look = ("microphone.slash", .systemOrange, VoiceRule.failure(reason)) }
            else { look = ("microphone", .tertiaryLabelColor, listening.state.tip) }
        case .mutedByUser, .mutedByRecording: look = ("microphone.slash", nil, listening.state.tip)
        case .notAllowed: look = ("microphone.slash", .systemOrange, listening.state.tip)
        }
        voiceButton.show(symbol: look.symbol, tint: look.tint, level: listening.step.map { Double($0) / 6 })
        if voiceButton.helpText != look.tip { voiceButton.helpText = look.tip }
    }

    /// Fill the microphone with the level while the user speaks: six steps from 12 dB above silence to −10 dBFS.
    private func showVoiceLevel(_ level: Double, isSpeech: Bool) {
        let step = isSpeech ? min(6, max(1, Int(((level + 46) / 36 * 6).rounded(.up)))) : nil
        guard step != listening.step else { return }
        listening.step = step
        showVoiceButton()
    }

    /// Say something about listening on the bar for 4 s.
    func showVoiceNotice(_ text: String) {
        listening.notice = (text, actingClock())
        announce(text)
        refresh()
    }

    /// The bar's line while {@link HUD.showVoiceNotice} says something.
    func voiceNoticeLine() -> String? {
        guard let notice = listening.notice else { return nil }
        guard actingClock() - notice.at < LayoutRule.noticeSeconds else { listening.notice = nil; return nil }
        return notice.text
    }
}
