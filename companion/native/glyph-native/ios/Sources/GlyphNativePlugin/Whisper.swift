// SPDX-License-Identifier: GPL-3.0-or-later
// glyphOS's own speech recognition on the iPhone: OpenAI's Whisper (large-v3-turbo, compressed to
// 632 MB by Argmax), run on the phone by WhisperKit (Core ML, the Neural Engine). Downloaded once
// from Hugging Face; then offline, every language, the language found by itself. Apple's
// recognizer is only the fallback while it is not downloaded.
import CoreML
import Foundation
import UIKit
import WhisperKit
import os

actor LocalWhisper {
    static let shared = LocalWhisper()

    /// The model: large-v3-turbo, compressed (within 1% of its error rate, 1.6 GB → 632 MB).
    static let variant = "openai_whisper-large-v3-v20240930_turbo_632MB"
    static let size = "632 MB"

    /// The model in memory (loaded once, kept while the app runs); never leaves this actor.
    private var pipe: WhisperKit?
    private var busy = false
    private static let flags = Flags()

    /// Where it is kept: Application Support (kept across launches).
    private static var base: URL {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("whisper", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private static var folderKey: String { "glyph.whisper.folder.\(variant)" }

    private static func whole(_ url: URL) -> Bool {
        ["AudioEncoder.mlmodelc", "TextDecoder.mlmodelc", "MelSpectrogram.mlmodelc"]
            .allSatisfy { FileManager.default.fileExists(atPath: url.appendingPathComponent($0).path) }
    }

    /// The model's folder, once downloaded whole. Kept as a path inside Application Support, not
    /// a whole path: the app's folder has a new name at every install from Xcode, and the old whole
    /// path made a model that was still there look gone (downloaded again at every install).
    nonisolated var folder: URL? {
        if let saved = UserDefaults.standard.string(forKey: Self.folderKey) {
            // Saved as a whole path (until 0.5.3) or inside the base: its part after "whisper/".
            let inside = saved.range(of: "/whisper/").map { String(saved[$0.upperBound...]) } ?? saved
            let url = Self.base.appendingPathComponent(inside, isDirectory: true)
            if Self.whole(url) { return url }
        }
        // Where WhisperKit puts it, or anywhere under the base.
        let usual = Self.base.appendingPathComponent("models/argmaxinc/whisperkit-coreml/\(Self.variant)", isDirectory: true)
        if Self.whole(usual) { return usual }
        if let walk = FileManager.default.enumerator(at: Self.base, includingPropertiesForKeys: [.isDirectoryKey]) {
            for case let url as URL in walk where url.lastPathComponent == Self.variant {
                if Self.whole(url) { return url }
            }
        }
        return nil
    }

    nonisolated var isDownloaded: Bool { folder != nil }
    nonisolated var isDownloading: Bool { Self.flags.downloading }

    func download(progress: @escaping @Sendable (Double) -> Void) async throws {
        guard Self.flags.start() else { throw Failure("already downloading") }
        defer { Self.flags.stop() }
        let url = try await WhisperKit.download(variant: Self.variant, downloadBase: Self.base) { p in
            progress(p.fractionCompleted)
        }
        Self.flags.failed = nil
        // Inside the base (survives a new install): "models/argmaxinc/…".
        let base = Self.base.standardizedFileURL.path
        let path = url.standardizedFileURL.path
        UserDefaults.standard.set(path.hasPrefix(base) ? String(path.dropFirst(base.count + 1)) : path, forKey: Self.folderKey)
    }

    /// Loaded into memory (Core ML specializes it for this chip: a minute or two the very first
    /// time, seconds after). Called when the app starts and after the download, in the background.
    func prepare() async {
        // Going on with the app in the background too (iOS gives it some time: enough, usually).
        let bg = await MainActor.run { UIApplication.shared.beginBackgroundTask(withName: "whisper") }
        await LocalLLM.shared.release() // not both models in memory at once (iOS closed the app)
        do { try await load(gpu: await Self.onScreen()) } catch { Self.flags.failed = error.localizedDescription }
        await MainActor.run { UIApplication.shared.endBackgroundTask(bg) }
        /*
         * The chip made ready behind the start, not in front of it. Compiling for it is minutes of
         * Core ML with the whole phone behind it, and run first thing it took the start of the app
         * with it: one arm of the glasses connected and the other did not, head-up brought nothing
         * up, and "connect" in the app found no glasses at all — until the compiling finished, when
         * everything came good at once.
         *
         * Half a minute is enough for the glasses to be found and connected. Not while the user is
         * talking, and the phone's model is put out of memory for it (that is in readyNeuralEngine).
         */
        if !Self.aneReady {
            Task {
                try? await Task.sleep(nanoseconds: 30_000_000_000)
                await self.readyNeuralEngine()
            }
        }
    }

    // ── the Neural Engine ────────────────────────────────────────────────────────

    /// Whisper on the Neural Engine: several times quicker than the CPU, which is all iOS leaves an
    /// app in the background (the phone locked, in the pocket: how the glasses are used), and none
    /// of the GPU's memory (the phone's model keeps it). Core ML first compiles the model for it,
    /// once, which on this size takes minutes: done once in the background (below); until then,
    /// the GPU on screen and the CPU in the background, as before.
    private static var aneKey: String { "glyph.whisper.ane.\(variant)" }
    /// Made for the Neural Engine, by this very build of the app. iOS throws away what Core ML
    /// compiled whenever the app is installed again, so after an update "ready" was no longer
    /// true: the first load went looking for the Neural Engine, compiled for minutes with the
    /// phone hot and Juno deaf ("loading the transcription…") and nothing said why. With the
    /// build remembered, an update starts on the GPU in seconds, and the compiling is done
    /// afterwards, behind what already works (readyNeuralEngine).
    static var aneReady: Bool {
        UserDefaults.standard.bool(forKey: aneKey) && UserDefaults.standard.string(forKey: aneBuildKey) == build
    }
    private static var aneBuildKey: String { "glyph.whisper.aneBuild.\(variant)" }
    /// This build: its version, and when its program was written to the phone.
    private static let build: String = {
        let v = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "?"
        let at = (try? Bundle.main.executableURL?.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate)?.timeIntervalSince1970 ?? 0
        return "\(v).\(Int(at))"
    }()
    /// Tries that did not finish (the app closed while it compiled) or failed: two at most (no loop
    /// of crashes at each start), until the model changes.
    private static var aneTriesKey: String { "glyph.whisper.aneTries.\(variant).\(build)" } // each install its own goes

    /// The compiling for the Neural Engine, once, while the app has nothing else for Whisper to do:
    /// the models loaded as Whisper loads them (WhisperKit's own load), so Core ML keeps what it made
    /// for the loads that follow, and let go.
    private func readyNeuralEngine() async {
        guard !Self.aneReady, !Self.flags.aneRunning, let f = folder else { return }
        let tries = UserDefaults.standard.integer(forKey: Self.aneTriesKey)
        // Not while it is listening, and never with the phone's model also holding memory: one
        // Whisper in memory at a time (two of them and iOS closes the app).
        // Not while it is listening. The phone's model away first, so the memory it holds is not
        // what stops this (it was: 1.5 GB free with the larger model loaded never happened).
        await LocalLLM.shared.release()
        // Three goes, not two, and a go only counts once it has really begun; what went wrong is
        // kept, so the debug log says why the chip was never made ready instead of leaving it at
        // "ane: false".
        guard tries < 3, !busy, os_proc_available_memory() > 1_500_000_000 else {
            if tries >= 3 { Self.flags.aneWhy = "given up after \(tries) tries" }
            return
        }
        UserDefaults.standard.set(tries + 1, forKey: Self.aneTriesKey)
        // With room for two (3 GB free: this phone has it), the one in memory goes on hearing
        // while the other is compiled, and they are swapped when it is done: Juno is never deaf.
        // Without the room, the one in memory goes first and the app says it is getting ready.
        // (Tried: with 3 GB free, the one in memory kept hearing while the other compiled. On the
        // phone the compiling then never finished: the app went down in the middle, twice, with
        // both in memory. One Whisper at a time again: deaf for the minutes it takes, once.)
        let roomy = false
        if !roomy, let old = pipe {
            await old.unloadModels()
            pipe = nil
        }
        Self.flags.aneRunning = true
        if !roomy {
            Self.flags.ready = false
            Self.flags.preparing = true
            Self.flags.since = Date()
        }
        let started = Date()
        defer {
            Self.flags.aneRunning = false
            if !roomy { Self.flags.preparing = false }
        }
        do {
            let config = WhisperKitConfig(modelFolder: f.path, computeOptions: LocalWhisper.compute(.ane), verbose: false, prewarm: false, load: true, download: false)
            let kit = try await WhisperKit(config)
            // Not swapped in the middle of a sentence being heard.
            while busy { try await Task.sleep(nanoseconds: 30_000_000) }
            let before = pipe
            pipe = kit
            pipeUnit = .ane
            if let before { await before.unloadModels() }
            Self.flags.ane = true
            Self.flags.ready = true
            UserDefaults.standard.set(true, forKey: Self.aneKey)
            UserDefaults.standard.set(Self.build, forKey: Self.aneBuildKey)
            UserDefaults.standard.removeObject(forKey: Self.aneTriesKey)
            UserDefaults.standard.set(max(10, Int(Date().timeIntervalSince(started).rounded())), forKey: "glyph.whisper.aneSeconds")
        } catch {
            // It stays on the GPU (or the CPU in the background), as before: loaded again now.
            Self.flags.aneRefused = true
            Self.flags.aneWhy = error.localizedDescription
            if pipe == nil { try? await load(gpu: await Self.onScreen()) }
        }
    }

    enum Unit { case ane, gpu, cpu }

    static func compute(_ unit: Unit) -> ModelComputeOptions {
        switch unit {
        case .ane: return ModelComputeOptions(melCompute: .cpuOnly, audioEncoderCompute: .cpuAndNeuralEngine, textDecoderCompute: .cpuAndNeuralEngine)
        case .gpu: return ModelComputeOptions(melCompute: .cpuAndGPU, audioEncoderCompute: .cpuAndGPU, textDecoderCompute: .cpuAndGPU)
        case .cpu: return ModelComputeOptions(melCompute: .cpuOnly, audioEncoderCompute: .cpuOnly, textDecoderCompute: .cpuOnly)
        }
    }

    /// The model in memory now is the Neural Engine's (for the debug log).
    nonisolated var usingAne: Bool { Self.flags.ane }

    /// Room for Whisper beside the phone's model (kept loaded, it answers without loading again):
    /// only on the Neural Engine (not the GPU's memory), with memory to spare for it.
    nonisolated var roomBeside: Bool {
        guard Self.aneReady, !Self.flags.aneRefused else { return false }
        return os_proc_available_memory() > (Self.flags.ane ? 700_000_000 : 1_600_000_000)
    }

    /// How long the wait should be: loading it, or the one-off compiling for the Neural Engine.
    /// The last time's own length once it is known; before that, long enough not to lie.
    nonisolated var expectedSeconds: Int {
        if Self.flags.aneRunning {
            let a = UserDefaults.standard.integer(forKey: "glyph.whisper.aneSeconds")
            return a > 0 ? a : 240
        }
        let s = UserDefaults.standard.integer(forKey: "glyph.whisper.loadSeconds")
        return s > 0 ? s : 120
    }
    /// What it is doing, for the app and for Juno.
    nonisolated var stage: String { Self.flags.aneRunning ? "ane" : Self.flags.preparing ? "loading" : "" }
    /// Why the chip was never made ready, for the debug log.
    nonisolated var aneWhy: String { Self.flags.aneWhy }
    nonisolated var aneTries: Int { UserDefaults.standard.integer(forKey: Self.aneTriesKey) }

    nonisolated var isReady: Bool { Self.flags.ready }
    nonisolated var isPreparing: Bool { Self.flags.preparing }
    nonisolated var prepareError: String? { Self.flags.failed }
    /// Seconds since it began loading (0: not loading).
    nonisolated var preparingFor: Int { Self.flags.preparing ? Int(Date().timeIntervalSince(Self.flags.since ?? Date())) : 0 }

    func delete() async {
        if let p = pipe { await p.unloadModels() }
        pipe = nil
        Self.flags.ready = false
        if let f = folder { try? FileManager.default.removeItem(at: f) }
        UserDefaults.standard.removeObject(forKey: Self.folderKey)
    }

    /// The one load under way: whoever asks while it runs (Settings asking, Juno listening, the end of
    /// the download) waits for it, instead of loading a second copy of the model (two copies of a
    /// model this size run the phone out of memory, iOS closes the app, and it starts over).
    private var loading: Task<WhisperKit, Error>?

    /// On the Neural Engine (once compiled for it), else the GPU (the app on screen) or the CPU (in
    /// the background, the phone locked: iOS refuses the GPU there, "unable to compute the
    /// prediction"): the model loaded for the one it needs.
    private var pipeUnit: Unit = .gpu

    private func load(gpu: Bool = true) async throws {
        if let running = loading {
            _ = try? await running.value
        }
        let unit: Unit = Self.aneReady && !Self.flags.aneRefused ? .ane : (gpu ? .gpu : .cpu)
        if pipe != nil, pipeUnit == unit { return }
        guard let f = folder else { throw Failure("Whisper is not downloaded") }
        if let old = pipe { // the other one: away first (two copies do not fit)
            await old.unloadModels()
            pipe = nil
        }
        let first = !Self.flags.ready
        if first {
            Self.flags.preparing = true
            Self.flags.since = Date()
        }
        Self.flags.failed = nil
        // The Neural Engine once compiled for it (readyNeuralEngine); the GPU loads in seconds; the
        // CPU only in the background.
        let task = Task { () throws -> WhisperKit in
            let config = WhisperKitConfig(modelFolder: f.path, computeOptions: LocalWhisper.compute(unit), verbose: false, prewarm: false, load: true, download: false)
            return try await WhisperKit(config)
        }
        loading = task
        defer {
            loading = nil
            if first { Self.flags.preparing = false }
        }
        let started = Date()
        pipe = try await task.value
        pipeUnit = unit
        Self.flags.ane = unit == .ane
        if unit != .cpu && first {
            UserDefaults.standard.set(max(3, Int(Date().timeIntervalSince(started).rounded())), forKey: "glyph.whisper.loadSeconds")
        }
        Self.flags.ready = true
        Self.flags.failed = nil
    }

    private static func onScreen() async -> Bool {
        await MainActor.run { UIApplication.shared.applicationState != .background }
    }

    /// 16 kHz mono samples → the words and the language they are in. `language`: "it", "en"…, or
    /// nil to find it.
    func transcribe(_ samples: [Float], language: String?) async throws -> (text: String, language: String) {
        // One at a time (what is shown while listening, then the sentence): the actor lets calls
        // interleave at each await, the model does not.
        while busy { try await Task.sleep(nanoseconds: 30_000_000) }
        busy = true
        defer { busy = false }
        let bg = await MainActor.run { UIApplication.shared.beginBackgroundTask(withName: "whisper") }
        defer { Task { @MainActor in UIApplication.shared.endBackgroundTask(bg) } }
        try await load(gpu: await Self.onScreen())
        guard let pipe else { throw Failure("Whisper did not load") }
        let options = DecodingOptions(
            task: .transcribe,
            language: language,
            temperature: 0,
            // One pass, never again hotter when unsure (up to 5 more passes: most of the wait on a
            // hard sentence), and no longer than a sentence needs.
            temperatureFallbackCount: 0,
            sampleLength: 160,
            usePrefillPrompt: language != nil,
            detectLanguage: language == nil,
            skipSpecialTokens: true,
            withoutTimestamps: true,
            chunkingStrategy: samples.count > 16000 * 30 ? .vad : ChunkingStrategy.none
        )
        let results: [TranscriptionResult]
        do {
            results = try await pipe.transcribe(audioArray: samples, decodeOptions: options)
        } catch {
            // The Neural Engine refused (never seen; then not again while the app runs), or sent to
            // the background while on the GPU: again, on the CPU.
            let screen = await Self.onScreen()
            let wasAne = pipeUnit == .ane
            if wasAne { Self.flags.aneRefused = true } else if pipeUnit != .gpu || screen { throw error }
            try await load(gpu: wasAne && screen)
            guard let cpu = self.pipe else { throw error }
            results = try await cpu.transcribe(audioArray: samples, decodeOptions: options)
        }
        let text = results.map { $0.text }.joined(separator: " ")
            .replacingOccurrences(of: #"\[[^\]]*\]|\([^)]*\)"#, with: "", options: .regularExpression) // [Music], (silence)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return (text, results.first?.language ?? language ?? "")
    }

    /// A WAV of 16-bit samples (what the app sends) → floats; its header read, not assumed.
    static func samples(fromWav data: Data) -> [Float] {
        var offset = 12
        var pcm = Data()
        while offset + 8 <= data.count {
            let id = String(data: data.subdata(in: offset..<offset + 4), encoding: .ascii) ?? ""
            let size = Int(data.subdata(in: offset + 4..<offset + 8).withUnsafeBytes { $0.loadUnaligned(as: UInt32.self) }.littleEndian)
            let start = offset + 8
            if id == "data" {
                pcm = data.subdata(in: start..<min(data.count, start + size))
                break
            }
            offset = start + size + (size & 1)
        }
        if pcm.isEmpty, data.count > 44 { pcm = data.subdata(in: 44..<data.count) }
        let count = pcm.count / 2
        var out = [Float](repeating: 0, count: count)
        pcm.withUnsafeBytes { raw in
            for i in 0..<count {
                out[i] = Float(Int16(littleEndian: raw.loadUnaligned(fromByteOffset: i * 2, as: Int16.self))) / 32768
            }
        }
        return out
    }

    /// Downloading or not, readable from anywhere.
    final class Flags: @unchecked Sendable {
        private let lock = NSLock()
        private var on = false
        private var _ready = false, _preparing = false, _failed: String?, _since: Date?
        private var _aneWhy = ""
        var aneWhy: String { get { lock.lock(); defer { lock.unlock() }; return _aneWhy } set { lock.lock(); _aneWhy = newValue; lock.unlock() } }
        private var _ane = false, _aneRefused = false, _aneRunning = false
        /// Compiling for the Neural Engine right now (the one-off): it cannot hear while it runs.
        var aneRunning: Bool { get { lock.lock(); defer { lock.unlock() }; return _aneRunning } set { lock.lock(); _aneRunning = newValue; lock.unlock() } }
        /// The model in memory is the Neural Engine's.
        var ane: Bool { get { lock.lock(); defer { lock.unlock() }; return _ane } set { lock.lock(); _ane = newValue; lock.unlock() } }
        /// The Neural Engine failed once while the app runs: the GPU or the CPU until it starts again.
        var aneRefused: Bool { get { lock.lock(); defer { lock.unlock() }; return _aneRefused } set { lock.lock(); _aneRefused = newValue; lock.unlock() } }
        var since: Date? { get { lock.lock(); defer { lock.unlock() }; return _since } set { lock.lock(); _since = newValue; lock.unlock() } }
        var ready: Bool { get { lock.lock(); defer { lock.unlock() }; return _ready } set { lock.lock(); _ready = newValue; lock.unlock() } }
        var preparing: Bool { get { lock.lock(); defer { lock.unlock() }; return _preparing } set { lock.lock(); _preparing = newValue; lock.unlock() } }
        var failed: String? { get { lock.lock(); defer { lock.unlock() }; return _failed } set { lock.lock(); _failed = newValue; lock.unlock() } }
        var downloading: Bool { lock.lock(); defer { lock.unlock() }; return on }
        func start() -> Bool { lock.lock(); defer { lock.unlock() }; if on { return false }; on = true; return true }
        func stop() { lock.lock(); on = false; lock.unlock() }
    }

    struct Failure: LocalizedError {
        let message: String
        init(_ m: String) { message = m }
        var errorDescription: String? { message }
    }
}
