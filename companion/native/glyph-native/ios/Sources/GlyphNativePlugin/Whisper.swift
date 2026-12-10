// SPDX-License-Identifier: GPL-3.0-or-later
// glyphOS's own speech recognition on the iPhone: OpenAI's Whisper (large-v3-turbo, compressed to
// 632 MB by Argmax), run on the phone by WhisperKit (Core ML, the Neural Engine). Downloaded once
// from Hugging Face; then offline, every language, the language found by itself. Apple's
// recognizer is only the fallback while it is not downloaded.
import CoreML
import Foundation
import UIKit
import WhisperKit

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
        do { try await load() } catch { Self.flags.failed = error.localizedDescription }
        await MainActor.run { UIApplication.shared.endBackgroundTask(bg) }
    }

    /// How long loading took the last time (what the wait is counted down from); 45 s before the first.
    nonisolated var expectedSeconds: Int {
        let s = UserDefaults.standard.integer(forKey: "glyph.whisper.loadSeconds")
        return s > 0 ? s : 45
    }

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

    private func load() async throws {
        if pipe != nil { return }
        if let running = loading {
            pipe = try await running.value
            return
        }
        guard let f = folder else { throw Failure("Whisper is not downloaded") }
        Self.flags.preparing = true
        Self.flags.since = Date()
        Self.flags.failed = nil
        // On the GPU: loaded in seconds (the Neural Engine first compiles the model for itself, which
        // on this size can take many minutes the first time); the iPhone's GPU is fast enough.
        let task = Task { () throws -> WhisperKit in
            let compute = ModelComputeOptions(melCompute: .cpuAndGPU, audioEncoderCompute: .cpuAndGPU, textDecoderCompute: .cpuAndGPU)
            let config = WhisperKitConfig(modelFolder: f.path, computeOptions: compute, verbose: false, prewarm: false, load: true, download: false)
            return try await WhisperKit(config)
        }
        loading = task
        defer {
            loading = nil
            Self.flags.preparing = false
        }
        let started = Date()
        let kit = try await task.value
        if pipe == nil { pipe = kit }
        UserDefaults.standard.set(max(3, Int(Date().timeIntervalSince(started).rounded())), forKey: "glyph.whisper.loadSeconds")
        Self.flags.ready = true
        Self.flags.failed = nil
    }

    /// 16 kHz mono samples → the words and the language they are in. `language`: "it", "en"…, or
    /// nil to find it.
    func transcribe(_ samples: [Float], language: String?) async throws -> (text: String, language: String) {
        // One at a time (what is shown while listening, then the sentence): the actor lets calls
        // interleave at each await, the model does not.
        while busy { try await Task.sleep(nanoseconds: 30_000_000) }
        busy = true
        defer { busy = false }
        try await load()
        guard let pipe else { throw Failure("Whisper did not load") }
        let options = DecodingOptions(
            task: .transcribe,
            language: language,
            temperature: 0,
            usePrefillPrompt: language != nil,
            detectLanguage: language == nil,
            skipSpecialTokens: true,
            withoutTimestamps: true,
            chunkingStrategy: samples.count > 16000 * 30 ? .vad : ChunkingStrategy.none
        )
        let results = try await pipe.transcribe(audioArray: samples, decodeOptions: options)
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
