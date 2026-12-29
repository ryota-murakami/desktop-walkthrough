// Listening (issue 323): the microphone, the transcriber on this Mac, and from both of them the words of a Side question.
// The rules are in VoiceRules.swift. No sound leaves the Mac.
import AppKit
import AVFoundation
import CoreAudio
import Speech

/// Where the sound comes from: the microphone, or in a check a file.
protocol SoundSource: AnyObject {
    /// The device went away or changed: the sound has stopped, and the source is to be opened anew.
    var onBroken: (() -> Void)? { get set }
    /// Begin to hear.
    ///
    /// @param onSound - Gets the sound on the main thread, as {@link VoiceRule.sampleRate} samples a second of one channel.
    /// @throws When the device cannot be opened.
    func open(_ onSound: @escaping ([Int16]) -> Void) throws
    /// Stop. Once it is back no sound is taken any more, and macOS takes its orange dot away.
    func close()
}

/// Writes one utterance down.
protocol VoiceEar: AnyObject {
    func hear(_ sound: [Int16])
    /// The utterance is over.
    ///
    /// @returns Its words. May never come back: {@link Voice} waits {@link VoiceRule.answerLimit} and goes on.
    func finish() async -> String?
    /// Its words are not wanted any more.
    func drop()
}

/// The Mac's microphone.
///
/// Why it exists: `AVAudioEngine` gives the sound in the device's own form and stops without a word when the device
/// changes. Owned by {@link Voice}; opened only while {@link VoiceRule.state} says `listening`.
final class Microphone: SoundSource {
    enum Fault: LocalizedError {
        case noInput
        var errorDescription: String? { "マイクが見つかりません" }
    }

    var onBroken: (() -> Void)?
    private var engine: AVAudioEngine?
    private var watch: [(center: NotificationCenter, token: NSObjectProtocol)] = []

    func open(_ onSound: @escaping ([Int16]) -> Void) throws {
        close()
        let engine = AVAudioEngine(), input = engine.inputNode
        let device = input.outputFormat(forBus: 0)
        // Without an input device the format is empty, and a tap on it ends the process
        guard device.sampleRate > 0, device.channelCount > 0,
              let target = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: Double(VoiceRule.sampleRate), channels: 1, interleaved: true),
              let converter = AVAudioConverter(from: device, to: target) else { throw Fault.noInput }
        input.installTap(onBus: 0, bufferSize: AVAudioFrameCount(device.sampleRate / 50), format: device) { buffer, _ in
            // On the engine's own thread, which alone uses the converter
            guard let sound = Self.converted(buffer, by: converter, to: target), !sound.isEmpty else { return }
            DispatchQueue.main.async { onSound(sound) }
        }
        engine.prepare()
        try engine.start()
        self.engine = engine
        let broken: (Notification) -> Void = { [weak self] _ in self?.onBroken?() }
        let workspace = NSWorkspace.shared.notificationCenter
        watch = [(.default, NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main, using: broken)),
                 (workspace, workspace.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main, using: broken))]
    }

    func close() {
        for one in watch { one.center.removeObserver(one.token) }
        watch = []
        engine?.inputNode.removeTap(onBus: 0)
        engine?.stop()
        engine = nil
    }

    /// The same sound in the transcriber's form.
    private static func converted(_ buffer: AVAudioPCMBuffer, by converter: AVAudioConverter, to format: AVAudioFormat) -> [Int16]? {
        let room = AVAudioFrameCount(Double(buffer.frameLength) * format.sampleRate / buffer.format.sampleRate) + 32
        guard let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: room) else { return nil }
        var isGiven = false
        var fault: NSError?
        converter.convert(to: out, error: &fault) { _, status in
            // Not the end of the stream: the converter keeps the rest of a sample for the next buffer
            status.pointee = isGiven ? .noDataNow : .haveData
            defer { isGiven = true }
            return isGiven ? nil : buffer
        }
        guard fault == nil, let samples = out.int16ChannelData?[0] else { return nil }
        return Array(UnsafeBufferPointer(start: samples, count: Int(out.frameLength)))
    }
}

/// Apple's transcriber for Japanese, on this Mac: one for each utterance.
///
/// Why it exists: left alone it calls a text final 3 s after the end of speech; one analyzer for many utterances hangs for
/// 2 s when no sound follows; its quick results drop words (measured on 2026-12-26). A new one that is told where the
/// speech ends takes 0.4 s. Made by {@link SpeechEar.make} before it is needed, which takes up to 40 ms.
@MainActor final class SpeechEar: VoiceEar {
    static let locale = Locale(identifier: "ja-JP")

    private let transcriber = SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [], attributeOptions: [])
    private let analyzer: SpeechAnalyzer
    private let format: AVAudioFormat
    private let feeder: AsyncStream<AnalyzerInput>.Continuation
    private var reader: Task<String?, Never>?

    /// Put the Japanese model on this Mac when it is not there (143 MB, kept by macOS for every app).
    ///
    /// @param onInstall - Called when it has to be fetched, so that the bar can say so.
    static func prepare(onInstall: () -> Void) async throws {
        _ = try await AssetInventory.reserve(locale: locale)
        let transcriber = SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [], attributeOptions: [])
        guard let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) else { return }
        onInstall()
        try await request.downloadAndInstall()
    }

    static func make() async throws -> SpeechEar {
        guard let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: Double(VoiceRule.sampleRate), channels: 1, interleaved: true) else { throw Microphone.Fault.noInput }
        let (input, feeder) = AsyncStream.makeStream(of: AnalyzerInput.self)
        let ear = SpeechEar(format: format, feeder: feeder)
        try await ear.analyzer.prepareToAnalyze(in: format)
        try await ear.analyzer.start(inputSequence: input)
        ear.read()
        return ear
    }

    private init(format: AVAudioFormat, feeder: AsyncStream<AnalyzerInput>.Continuation) {
        self.format = format
        self.feeder = feeder
        analyzer = SpeechAnalyzer(modules: [transcriber], options: .init(priority: .userInitiated, modelRetention: .processLifetime))
    }

    private func read() {
        let results = transcriber.results
        reader = Task {
            var text = ""
            do { for try await result in results where result.isFinal { text += String(result.text.characters) } } catch { return nil }
            return text
        }
    }

    nonisolated func hear(_ sound: [Int16]) {
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(sound.count)), let samples = buffer.int16ChannelData?[0] else { return }
        buffer.frameLength = AVAudioFrameCount(sound.count)
        for (index, sample) in sound.enumerated() { samples[index] = sample }
        feeder.yield(AnalyzerInput(buffer: buffer))
    }

    nonisolated func finish() async -> String? {
        feeder.finish()
        do { try await analyzer.finalizeAndFinishThroughEndOfInput() } catch { return nil }
        return await reader?.value
    }

    nonisolated func drop() {
        feeder.finish()
        Task.detached { [analyzer] in await analyzer.cancelAndFinishNow() }
    }
}

/// Whether another app records now: a call, or a dictation tool.
///
/// Why it exists: a dictation into the Mirror's Input box would otherwise be asked a second time, and a call written down.
/// Reads properties of CoreAudio alone: no device is opened and no permission needed.
enum OtherRecordings {
    /// @returns nil when CoreAudio did not say it ({@link VoiceRule.isRecording}).
    static func isRunning() -> Bool? {
        let own = ProcessInfo.processInfo.processIdentifier
        return processes().flatMap { VoiceRule.isRecording($0.map { recording($0, own: own) }) }
    }

    private static func recording(_ process: AudioObjectID, own: pid_t) -> VoiceRule.Recording {
        let running = value(process, kAudioProcessPropertyIsRunningInput, UInt32(0)), pid = value(process, kAudioProcessPropertyPID, pid_t(0))
        // It ended since the list was read
        if [running.status, pid.status].contains(kAudioHardwareBadObjectError) { return .no }
        guard running.status == noErr else { return .unknown }
        guard running.found == 1 else { return .no }
        guard pid.status == noErr else { return .unknown }
        return pid.found == own ? .no : .yes
    }

    private static func address(_ selector: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress(mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    }

    private static func value<Value: FixedWidthInteger>(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector, _ initial: Value) -> (found: Value, status: OSStatus) {
        var place = address(selector), found = initial, size = UInt32(MemoryLayout<Value>.size)
        let status = AudioObjectGetPropertyData(object, &place, 0, nil, &size, &found)
        return (found, status)
    }

    private static func processes() -> [AudioObjectID]? {
        let system = AudioObjectID(kAudioObjectSystemObject)
        var place = address(kAudioHardwarePropertyProcessObjectList), size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(system, &place, 0, nil, &size) == noErr else { return nil }
        var ids = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
        guard AudioObjectGetPropertyData(system, &place, 0, nil, &size, &ids) == noErr else { return nil }
        return Array(ids.prefix(Int(size) / MemoryLayout<AudioObjectID>.size))
    }
}

/// Looks for another recording twice a second, beside the main thread: one look takes 5 ms.
///
/// Why it exists: CoreAudio says which processes record, one by one, and the HUD draws on the main thread. Owned by
/// {@link Listening}; runs while a mode of `voice.mode` is chosen.
final class RecordingWatch {
    private let queue = DispatchQueue(label: "dw.recordings", qos: .utility)
    private var timer: DispatchSourceTimer?
    /// What the last look found. Main thread only.
    private(set) var isRecording = false
    /// Whether macOS answered the last one: without that nobody knows of a call that goes on.
    private(set) var hasLooked = false
    /// Replaced by the acting check.
    var look: () -> Bool? = OtherRecordings.isRunning

    /// Look, or stop looking.
    func run(_ isOn: Bool) {
        guard isOn != (timer != nil) else { return }
        guard isOn else { timer?.cancel(); timer = nil; (isRecording, hasLooked) = (false, false); return }
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now(), repeating: 0.5, leeway: .milliseconds(50))
        timer.setEventHandler { [weak self, weak timer, look] in
            let found = look()
            // Not after it was stopped: the look that was under way says nothing any more
            DispatchQueue.main.async { if let self, let timer, self.timer === timer { (self.isRecording, self.hasLooked) = (found == true, found != nil) } }
        }
        timer.resume()
        self.timer = timer
    }
}

/// Listens, and gives the words of a Side question as they are complete.
///
/// Why it exists: ryotamurakami keeps the eyes on the screen and just asks (issue 323). It brings together the sound, the
/// gate that finds speech in it ({@link VoiceGate}), one {@link VoiceEar} for each utterance and the turn they make
/// ({@link VoiceTurn}). Owned by {@link HUD}, which opens and closes it with {@link VoiceRule.state}. Main thread only.
final class Voice {
    /// What to do with the words: ask a draft, let it go, take it back.
    var onStep: (VoiceTurn.Step) -> Void = { _ in }
    /// The first words of a question begin: where the pointer is, and which Dialog is open, counts now and not when they are
    /// written down a second later.
    ///
    /// @param utterance - The first of its utterances ({@link firstUtterance}).
    var onBegin: (Int) -> Void = { _ in }
    /// The level of the sound in dBFS and whether it is speech, 50 times a second.
    var onLevel: (_ level: Double, _ isSpeech: Bool) -> Void = { _, _ in }
    /// The microphone could not be opened three times in a row, with the reason.
    var onFailure: (String) -> Void = { _ in }
    /// Whether the HUD plays a sound of its own now: it is no speech.
    var isPlaying: () -> Bool = { false }

    /// How long an ear may take ({@link VoiceRule.answerLimit}).
    var answerLimit = VoiceRule.answerLimit
    /// How long making one may take ({@link VoiceRule.makeLimit}).
    var makeLimit = VoiceRule.makeLimit
    /// Between two tries to open the source.
    var retryPause = 0.5

    private let source: SoundSource
    private let makeEar: () async throws -> VoiceEar

    private var gate = VoiceGate()
    private var turn = VoiceTurn()
    /// Samples that make no whole piece yet.
    private var rest: [Int16] = []
    /// The last pieces before speech, which begins a little before the gate is sure of it.
    private var before: [[Int16]] = []
    private var current: Utterance?
    private var lastUtterance = 0
    /// The ear for the next utterance, made ready beforehand.
    private var nextEar: VoiceEar?
    private var isMakingEar = false
    /// Counts the openings: sound and ears of an earlier one are not wanted any more.
    private var opening = 0

    private(set) var isOpen = false
    /// Whether nothing is being spoken, written down or waited for.
    var isEmpty: Bool { turn.isEmpty }
    /// The first utterance of a question, by its number.
    func firstUtterance(of question: Int) -> Int? { turn.firstUtterance[question] }
    /// Whether the words of a question came after it was over ({@link VoiceTurn.late}).
    func isLate(_ question: Int) -> Bool { turn.late.contains(question) }
    /// Whether the question that an utterance is in is over and waits for its words.
    func isOver(_ utterance: Int) -> Bool { turn.isOver(utterance) }

    /// One stretch of speech and the ear that writes it down.
    private final class Utterance {
        let id: Int
        var samples: [Int16]
        /// Samples the ear has got.
        var fed = 0
        var ear: VoiceEar?
        var isOver = false
        /// The second ear for the same samples: the first one hung.
        var isSecondTry = false
        init(id: Int, samples: [Int16]) { self.id = id; self.samples = samples }
    }

    init(source: SoundSource, makeEar: @escaping () async throws -> VoiceEar) {
        self.source = source
        self.makeEar = makeEar
        source.onBroken = { [weak self] in self?.openAgain() }
    }

    /// Begin to listen.
    func open() {
        guard !isOpen else { return }
        isOpen = true
        begin(tries: 3)
    }

    /// Stop listening. A sentence that is over is still asked, also when its words come later.
    ///
    /// @param keepsSpeech - Speech that goes on is over now: the user let the keys go with the last word. Else it is
    ///   dropped: a mute, or another app that records.
    func close(keepsSpeech: Bool = false) {
        guard isOpen else { return }
        isOpen = false
        opening += 1
        source.close()
        if let current {
            if keepsSpeech, case .ended(let last, _)? = gate.end() { over(current, at: last) } else { current.ear?.drop() }
        }
        forget()
        steps(turn.close())
    }

    /// esc: nothing said so far is asked.
    func drop() {
        current?.ear?.drop()
        current = nil
        steps(turn.drop())
    }

    private func begin(tries: Int) {
        opening += 1
        let now = opening
        forget()
        prepareEar()
        do {
            try source.open { [weak self] sound in
                guard let self, self.opening == now else { return }
                self.take(sound)
            }
        } catch {
            guard tries > 1 else { isOpen = false; return onFailure(error.localizedDescription) }
            DispatchQueue.main.asyncAfter(deadline: .now() + retryPause) { [weak self] in
                guard let self, self.isOpen, self.opening == now else { return }
                self.begin(tries: tries - 1)
            }
        }
    }

    /// The device changed, or the Mac slept: the engine is made anew.
    private func openAgain() {
        guard isOpen else { return }
        source.close()
        drop()
        begin(tries: 3)
    }

    private func forget() {
        gate = VoiceGate()
        rest = []
        before = []
        current = nil
    }

    // MARK: sound

    private func take(_ sound: [Int16]) {
        rest += sound
        var from = 0
        while rest.count - from >= VoiceRule.piece {
            hear(Array(rest[from..<(from + VoiceRule.piece)]))
            from += VoiceRule.piece
        }
        rest.removeFirst(from)
    }

    private func hear(_ piece: [Int16]) {
        // The HUD's own sound counts as the silence it covers
        let level = isPlaying() ? gate.background : VoiceRule.level(piece[...])
        before.append(piece)
        if before.count > VoiceGate.keptBefore + VoiceGate.among { before.removeFirst() }
        current?.samples += piece
        switch gate.hear(level) {
        case .began(_, let from):
            lastUtterance += 1
            // The gate names the sample it begins at; `before` ends with this piece
            let kept = min(before.count, (gate.judged - from) / VoiceRule.piece)
            current = Utterance(id: lastUtterance, samples: before.suffix(kept).flatMap { $0 })
            if turn.beginsQuestion { onBegin(lastUtterance) }
            steps(turn.began(lastUtterance))
            current?.ear = nextEar
            nextEar = nil
            prepareEar()
        case .ended(let last, _):
            if let current { over(current, at: last) }
            current = nil
        case nil: break
        }
        if let current { feed(current) }
        onLevel(level, gate.isOpen)
        steps(turn.judged(through: gate.judged, pending: gate.pending))
    }

    private func over(_ utterance: Utterance, at sample: Int) {
        utterance.isOver = true
        turn.ended(utterance.id, at: sample)
        feed(utterance)
    }

    private func steps(_ steps: [VoiceTurn.Step]) { steps.forEach(onStep) }

    // MARK: ears

    /// Make an ear, and wait no longer than the limit: a making that hangs would hold back every question after it.
    ///
    /// @param settle - Called once, with nil when there is none.
    private func makeOne(_ settle: @escaping (VoiceEar?) -> Void) {
        // Let go with the first answer: one that hangs must not keep the sound of its utterance
        var waiting: ((VoiceEar?) -> Void)? = settle
        let once: (VoiceEar?) -> Void = { ear in
            guard let settle = waiting else { ear?.drop(); return }
            waiting = nil
            settle(ear)
        }
        // Not cancelled at the limit: one that is loading Apple's model makes the next one quick
        Task { @MainActor [makeEar] in once(try? await makeEar()) }
        DispatchQueue.main.asyncAfter(deadline: .now() + makeLimit) { once(nil) }
    }

    private func prepareEar() {
        guard nextEar == nil, !isMakingEar else { return }
        isMakingEar = true
        makeOne { [weak self] ear in
            guard let self else { ear?.drop(); return }
            self.isMakingEar = false
            // Speech began before it was ready: it gets what was said so far
            if let current = self.current, current.ear == nil, let ear {
                current.ear = ear
                self.feed(current)
                self.prepareEar()
            } else {
                self.nextEar = ear
            }
        }
    }

    /// Give an ear what it has not heard yet, and ask it for the words when the utterance is over.
    private func feed(_ utterance: Utterance) {
        guard let ear = utterance.ear else {
            // None was ready through the whole utterance: one is made for it now
            if utterance.isOver { tryAgain(utterance) }
            return
        }
        if utterance.fed < utterance.samples.count {
            ear.hear(Array(utterance.samples[utterance.fed...]))
            utterance.fed = utterance.samples.count
        }
        guard utterance.isOver else { return }
        askForWords(utterance, ear)
    }

    /// Wait for the words, and no longer than the limit: an analyzer that hangs does not come back by itself.
    private func askForWords(_ utterance: Utterance, _ ear: VoiceEar) {
        var isSettled = false
        let settle: (String?, Bool) -> Void = { [weak self] text, isLate in
            guard !isSettled else { return }
            isSettled = true
            if isLate { ear.drop() }
            guard let self else { return }
            guard text == nil, !utterance.isSecondTry else { return self.steps(self.turn.wrote(text, for: utterance.id)) }
            self.tryAgain(utterance)
        }
        Task { @MainActor in settle(await ear.finish(), false) }
        DispatchQueue.main.asyncAfter(deadline: .now() + answerLimit) { settle(nil, true) }
    }

    /// The samples were kept: a new ear hears them once more, as fast as it can.
    private func tryAgain(_ utterance: Utterance) {
        guard !utterance.isSecondTry else { return steps(turn.wrote(nil, for: utterance.id)) }
        utterance.isSecondTry = true
        utterance.fed = 0
        // The one that is ready for the next utterance is the quickest
        if let ready = nextEar {
            nextEar = nil
            utterance.ear = ready
            feed(utterance)
            return prepareEar()
        }
        makeOne { [weak self] ear in
            guard let self else { ear?.drop(); return }
            guard let ear else { return self.steps(self.turn.wrote(nil, for: utterance.id)) }
            utterance.ear = ear
            self.feed(utterance)
        }
    }
}
