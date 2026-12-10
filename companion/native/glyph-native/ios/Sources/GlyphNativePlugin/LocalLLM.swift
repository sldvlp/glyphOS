// SPDX-License-Identifier: GPL-3.0-or-later
// Qwen 2.5 on the iPhone, by llama.cpp (its xcframework, fetched by scripts/companion.sh): the
// assistant and the translator with no network and no account. The model is downloaded once
// (Hugging Face, Qwen's own GGUF) into Application Support. It runs on the CPU: Metal is not
// allowed with the phone locked, and the glasses' apps go on then.
import Foundation
import llama
import os

enum LocalLLMError: LocalizedError {
    case load(String), decode, tokenize, stopped
    var errorDescription: String? {
        switch self {
        case .load(let why): return "could not load the model (\(why))"
        case .decode: return "the model stopped"
        case .tokenize: return "the text could not be read"
        case .stopped: return "dropped: something else was asked"
        }
    }
}

actor LocalLLM {
    struct Model {
        let id: String, file: String, url: String, size: String
        static let small = Model(id: "qwen2.5-1.5b", file: "qwen2.5-1.5b-instruct-q4_k_m.gguf",
                                 url: "https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf",
                                 size: "1.1 GB")
        static let medium = Model(id: "qwen2.5-3b", file: "qwen2.5-3b-instruct-q4_k_m.gguf",
                                  url: "https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf",
                                  size: "2.1 GB")
        /// Meta's: Italian among the languages it was made for.
        static let llama = Model(id: "llama3.2-3b", file: "Llama-3.2-3B-Instruct-Q4_K_M.gguf",
                                 url: "https://huggingface.co/bartowski/Llama-3.2-3B-Instruct-GGUF/resolve/main/Llama-3.2-3B-Instruct-Q4_K_M.gguf",
                                 size: "2.0 GB")
        /// A preset by its id, or any GGUF on Hugging Face as "owner/repo/file.gguf" (the app finds the file).
        static func named(_ id: String?) -> Model {
            guard let id = id else { return small }
            for m in [small, medium, llama] where m.id == id { return m }
            let parts = id.split(separator: "/").map(String.init)
            if parts.count >= 3, let file = parts.last, file.lowercased().hasSuffix(".gguf") {
                let repo = parts.dropLast().joined(separator: "/")
                return Model(id: id, file: file, url: "https://huggingface.co/\(repo)/resolve/main/\(file)", size: "?")
            }
            return small
        }
    }

    static let shared = LocalLLM()

    private var model: OpaquePointer?
    private var loadedId: String?
    private var loadedGpu = false
    /// The context kept from one answer to the next, and the tokens in it: a question that starts
    /// as the last one did (Juno's instructions, the tools; the same prompt again after a tool's
    /// result) has that part read once, not again each time (it was most of the wait).
    private var ctx: OpaquePointer?
    private var ctxTokens: [llama_token] = []
    /// How the talk's memory is kept: the file of Juno's instructions is read back only into the same.
    private var kvTag = "f16"
    /// For a model whose memory cannot be cut back (Qwen 3.5's recurrent layers): the state at the
    /// end of the last prompt, in memory. The next round of the same question (the tool's result
    /// after the model's call) goes on from it, instead of reading the whole question again.
    private var mark: (tokens: [llama_token], state: [UInt8])?
    /// Bumped to drop whatever is being generated: the user asked something else, and the old
    /// answer must stop at once instead of holding the phone for minutes (it was taking 160 s
    /// while the new question waited behind it).
    private static let stopped = Stopper()
    final class Stopper: @unchecked Sendable {
        private let lock = NSLock()
        private var n = 0
        var now: Int { lock.lock(); defer { lock.unlock() }; return n }
        func bump() { lock.lock(); n += 1; lock.unlock() }
    }
    nonisolated static func stop() { stopped.bump() }

    // ── the file ────────────────────────────────────────────────────────────────

    static func folder() -> URL {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("models", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    static func path(_ m: Model) -> URL { folder().appendingPathComponent(m.file) }

    static func isDownloaded(_ m: Model) -> Bool {
        let attrs = try? FileManager.default.attributesOfItem(atPath: path(m).path)
        return ((attrs?[.size] as? NSNumber)?.int64Value ?? 0) > 100_000_000
    }

    static func delete(_ m: Model) {
        try? FileManager.default.removeItem(at: path(m))
    }

    private static var downloads: [Downloader] = []

    /// `wifiOnly`: iOS itself holds the download back off Wi-Fi (the app downloads the models by
    /// itself on the first run: never on the user's data).
    static func download(_ m: Model, wifiOnly: Bool = false, progress: @escaping (Double) -> Void, done: @escaping (Error?) -> Void) {
        let d = Downloader(model: m, wifiOnly: wifiOnly, progress: progress, done: done)
        downloads.append(d)
        d.start()
    }

    final class Downloader: NSObject, URLSessionDownloadDelegate {
        let model: Model
        let wifiOnly: Bool
        let progress: (Double) -> Void
        let done: (Error?) -> Void
        var lastSaid = 0.0

        init(model: Model, wifiOnly: Bool, progress: @escaping (Double) -> Void, done: @escaping (Error?) -> Void) {
            self.model = model
            self.wifiOnly = wifiOnly
            self.progress = progress
            self.done = done
        }

        func start() {
            let config = URLSessionConfiguration.default
            if wifiOnly {
                // Not on the user's data, and it waits by itself for Wi-Fi to come back.
                config.allowsExpensiveNetworkAccess = false
                config.allowsConstrainedNetworkAccess = false
                config.waitsForConnectivity = true
                config.timeoutIntervalForResource = 24 * 3600
            }
            let session = URLSession(configuration: config, delegate: self, delegateQueue: nil)
            session.downloadTask(with: URL(string: model.url)!).resume()
        }

        func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData _: Int64,
                        totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
            guard totalBytesExpectedToWrite > 0 else { return }
            let f = Double(totalBytesWritten) / Double(totalBytesExpectedToWrite)
            if f - lastSaid >= 0.01 || f >= 1 {
                lastSaid = f
                progress(f)
            }
        }

        func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
            let target = LocalLLM.path(model)
            try? FileManager.default.removeItem(at: target)
            do {
                try FileManager.default.moveItem(at: location, to: target)
                var url = target
                var values = URLResourceValues()
                values.isExcludedFromBackup = true // 1-2 GB: not into iCloud backups
                try? url.setResourceValues(values)
                done(nil)
            } catch {
                done(error)
            }
            session.finishTasksAndInvalidate()
        }

        func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
            if let error = error {
                done(error)
                session.finishTasksAndInvalidate()
            }
        }
    }

    // ── running it ─────────────────────────────────────────────────────────────

    /// `gpu`: Metal, much faster (the app is on screen); the CPU otherwise (Metal is refused with
    /// the phone locked). The model is loaded again when that changes.
    private func load(_ m: Model, gpu: Bool) throws -> OpaquePointer {
        if let model = model, loadedId == m.id, loadedGpu == gpu { return model }
        if let c = ctx {
            llama_free(c)
            ctx = nil
            ctxTokens = []
        }
        mark = nil
        if let old = model {
            llama_model_free(old)
            model = nil
        }
        llama_backend_init()
        var params = llama_model_default_params()
        params.n_gpu_layers = gpu ? 99 : 0
        guard let loaded = llama_model_load_from_file(LocalLLM.path(m).path, params) else {
            throw LocalLLMError.load(m.file)
        }
        model = loaded
        loadedId = m.id
        loadedGpu = gpu
        return loaded
    }

    /// The model's own chat format (its template, as llama.cpp knows it); ChatML if it has none.
    private static func format(_ model: OpaquePointer, _ messages: [(String, String)]) -> String {
        let thinks = llama_model_chat_template(model, nil).map { String(cString: $0).contains("<think>") } ?? false
        var turns = messages
        if thinks {
            // This question's rounds (its tool calls, after the user's words) written back as the model
            // wrote them, after its empty thinking, as Qwen's own template does: the prompt then goes
            // on from the last one token for token, and what was read stays read.
            let asked = turns.lastIndex { $0.0 == "user" && !$0.1.hasPrefix("<tool_response>") } ?? -1
            for i in turns.indices where i > asked && turns[i].0 == "assistant" && !turns[i].1.hasPrefix("<think>") {
                turns[i].1 = "<think>\n\n</think>\n\n" + turns[i].1
            }
        }
        let text = formatTurns(model, turns)
        // Qwen 3 / 3.5 think aloud first (a <think> block: seconds of words nobody reads): an empty
        // one in its place, so it answers at once.
        if thinks, text.hasSuffix("<|im_start|>assistant\n") {
            return text + "<think>\n\n</think>\n\n"
        }
        return text
    }

    private static func formatTurns(_ model: OpaquePointer, _ messages: [(String, String)]) -> String {
        guard let tmpl = llama_model_chat_template(model, nil) else { return chatML(messages) }
        let roles = messages.map { strdup($0.0) }, contents = messages.map { strdup($0.1) }
        defer { roles.forEach { free($0) }; contents.forEach { free($0) } }
        var chat = (0..<messages.count).map { llama_chat_message(role: UnsafePointer(roles[$0]), content: UnsafePointer(contents[$0])) }
        var size = Int32(messages.reduce(0) { $0 + $1.1.utf8.count } * 2 + 512)
        for _ in 0..<2 {
            var buf = [CChar](repeating: 0, count: Int(size))
            let n = llama_chat_apply_template(tmpl, &chat, chat.count, true, &buf, size)
            if n < 0 { return chatML(messages) }
            if n <= size { return String(decoding: buf[0..<Int(n)].map { UInt8(bitPattern: $0) }, as: UTF8.self) }
            size = n
        }
        return chatML(messages)
    }

    /// Qwen's chat format (ChatML), with the special tokens parsed.
    private static func chatML(_ messages: [(String, String)]) -> String {
        var s = ""
        for (role, content) in messages {
            s += "<|im_start|>\(role)\n\(content)<|im_end|>\n"
        }
        return s + "<|im_start|>assistant\n"
    }

    /// Out of memory: the model and its context freed. Before Whisper runs (its model on the GPU too):
    /// both at once wired most of the phone's memory, and iOS closed the app (JetsamEvent
    /// "fc-thrashing", 6.5 GB wired). Loaded again at the next question (from the file, ~1-2 s).
    func release() {
        mark = nil
        if let c = ctx {
            llama_free(c)
            ctx = nil
            ctxTokens = []
        }
        if let m = model {
            llama_model_free(m)
            model = nil
            loadedId = nil
        }
    }

    var isLoaded: Bool { model != nil }

    /// Set once if an 8-bit talk memory ever failed to read: from then on, 16 bits only.
    static var eightBitRefused: Bool {
        get { UserDefaults.standard.bool(forKey: "glyph.junoKv8Refused") }
        set { UserDefaults.standard.set(newValue, forKey: "glyph.junoKv8Refused") }
    }

    /// The last model asked for: loaded again ahead of time (preload) once Whisper is done with the GPU.
    private(set) var lastModel: Model?

    /// In memory before the question comes (the model file read while the app finishes the words).
    func preload(gpu: Bool) {
        guard let m = lastModel, model == nil else { return }
        _ = try? load(m, gpu: gpu)
    }

    // ── the part read once ───────────────────────────────────────────────────────

    static func tokenize(_ vocab: OpaquePointer?, _ text: String) -> [llama_token]? {
        let utf8 = Array(text.utf8CString)
        let needed = -llama_tokenize(vocab, utf8, Int32(utf8.count - 1), nil, 0, true, true)
        guard needed > 0 else { return nil }
        var tokens = [llama_token](repeating: 0, count: Int(needed))
        let n = llama_tokenize(vocab, utf8, Int32(utf8.count - 1), &tokens, needed, true, true)
        return n > 0 ? Array(tokens[0..<Int(n)]) : nil
    }

    /// How many of the prompt's first tokens are the instructions (and tools): the prompt with any
    /// other question in it starts with them too.
    static func stableCount(_ model: OpaquePointer, _ vocab: OpaquePointer?, _ messages: [(String, String)], _ tokens: [llama_token]) -> Int {
        guard let system = messages.first, system.0 == "system",
              let other = tokenize(vocab, format(model, [system, ("user", "\u{2}")])) else { return 0 }
        var k = 0
        while k < other.count, k < tokens.count, other[k] == tokens[k] { k += 1 }
        return max(0, k - 2) // not the last tokens, where the two differ (a word can join the next)
    }

    /// One file for each model (Automatic goes from the small to the larger and back), and for each
    /// way its memory is kept (8 or 16 bits: one cannot be read into the other).
    static func prefixURL(_ m: Model, _ tag: String) -> URL {
        let name = m.id.replacingOccurrences(of: "/", with: "_")
        return FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("juno-prefix-\(name)-\(tag).state")
    }

    static func key(_ m: Model, _ prefix: [llama_token]) -> String {
        var h: UInt64 = 1469598103934665603
        for t in prefix { h = (h ^ UInt64(UInt32(bitPattern: t))) &* 1099511628211 }
        return "\(m.id)|\(prefix.count)|\(h)"
    }

    static func prefixOnFile(_ m: Model, _ prefix: [llama_token], _ tag: String) -> Bool {
        UserDefaults.standard.string(forKey: "glyph.junoPrefix.\(m.id).\(tag)") == key(m, prefix)
            && FileManager.default.fileExists(atPath: prefixURL(m, tag).path)
    }

    private func savePrefix(_ ctx: OpaquePointer, _ m: Model, _ prefix: [llama_token]) {
        if LocalLLM.prefixOnFile(m, prefix, kvTag) { return }
        UserDefaults.standard.removeObject(forKey: "glyph.junoPrefix.\(m.id).\(kvTag)")
        let ok = prefix.withUnsafeBufferPointer { p in
            llama_state_seq_save_file(ctx, LocalLLM.prefixURL(m, kvTag).path, 0, p.baseAddress, p.count)
        }
        if ok > 0 { UserDefaults.standard.set(LocalLLM.key(m, prefix), forKey: "glyph.junoPrefix.\(m.id).\(kvTag)") }
    }

    private func loadPrefix(_ ctx: OpaquePointer, _ m: Model, _ prefix: [llama_token]) -> Bool {
        var got = [llama_token](repeating: 0, count: prefix.count + 8)
        var n: Int = 0
        let read = got.withUnsafeMutableBufferPointer { p in
            llama_state_seq_load_file(ctx, LocalLLM.prefixURL(m, kvTag).path, 0, p.baseAddress, p.count, &n)
        }
        if read == 0 || n != prefix.count || Array(got[0..<n]) != prefix {
            llama_memory_clear(llama_get_memory(ctx), true)
            UserDefaults.standard.removeObject(forKey: "glyph.junoPrefix.\(m.id).\(kvTag)")
            return false
        }
        return true
    }

    /// Memory to spare for `bytes` more, with a margin (iOS closes an app that takes too much).
    static func room(for bytes: Int) -> Bool {
        os_proc_available_memory() > bytes + 700_000_000
    }

    /// Room for this model: its file, and the talk's memory and the working room beside it. Asked
    /// for when it will not fit, iOS closes the app in the middle of the answer — it did, with the
    /// larger model and Whisper both in memory.
    func fits(_ m: Model) -> Bool {
        if m.id == loadedId { return true } // already in memory: nothing more to find
        let attrs = try? FileManager.default.attributesOfItem(atPath: LocalLLM.path(m).path)
        let file = (attrs?[.size] as? NSNumber)?.intValue ?? 0
        return file > 0 ? LocalLLM.room(for: file + 500_000_000) : true
    }

    /// `piece`: the answer so far, every few tokens (shown on the lenses as it is written).
    func generate(model m: Model, messages: [(String, String)], maxTokens: Int, gpu: Bool,
                  piece onPiece: ((String) -> Void)? = nil) throws -> String {
        let mine = LocalLLM.stopped.now
        func dropped() -> Bool { LocalLLM.stopped.now != mine }
        lastModel = m
        let model = try load(m, gpu: gpu)
        let vocab = llama_model_get_vocab(model)
        if ctx == nil {
            // Not swa_full (Gemma's window layers in full: ~300 MB more, with Whisper too the app
            // ran out of memory and closed): for Gemma the start is read again when it cannot be cut.
            func build(_ fa: llama_flash_attn_type, _ kv: ggml_type) -> OpaquePointer? {
                var cparams = llama_context_default_params()
                // Room for Juno's instructions, its tools and the talk, and not a token more: every
                // one of these is memory held for the whole answer, and at 8192 the larger model's
                // talk alone was over a gigabyte — which is what iOS was closing the app for.
                cparams.n_ctx = 6144
                cparams.n_batch = 1024 // the question read in five goes instead of nine
                cparams.n_ubatch = 512 // what it works on at once: left alone, it sets the memory
                // The two quick cores read and write. The four small ones are worse than no help
                // at all here: the work waits on memory, not on arithmetic, and five threads on
                // this chip were slower than three.
                let cores = ProcessInfo.processInfo.activeProcessorCount
                cparams.n_threads = Int32(max(2, min(3, cores / 2)))
                cparams.n_threads_batch = Int32(max(2, min(4, cores - 2)))
                cparams.flash_attn_type = fa
                cparams.type_k = kv
                cparams.type_v = kv
                return llama_init_from_model(model, cparams)
            }
            // Flash attention on the GPU: attention in one pass, and the talk's memory in 8 bits
            // instead of 16 — half of it, so the larger model fits beside Whisper. llama.cpp only
            // reads a quantized memory back with flash attention, and there is none on the CPU (the
            // phone in a pocket), so there it stays 16 bits. If the chip will not have it, or it
            // ever fails, the 16-bit way again, for good: no answer dies twice for this.
            var made: OpaquePointer? = nil
            var tag = "f16"
            if gpu, !LocalLLM.eightBitRefused {
                made = build(LLAMA_FLASH_ATTN_TYPE_ENABLED, GGML_TYPE_Q8_0)
                if made != nil { tag = "q8" }
            }
            if made == nil { made = build(LLAMA_FLASH_ATTN_TYPE_AUTO, GGML_TYPE_F16) }
            guard let built = made else { throw LocalLLMError.load("context") }
            ctx = built
            kvTag = tag
            ctxTokens = []
            mark = nil
            // The instructions' file from before 0.8.3 (one name for both ways): of no use now.
            let old = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
                .appendingPathComponent("juno-prefix-\(m.id.replacingOccurrences(of: "/", with: "_")).state")
            try? FileManager.default.removeItem(at: old)
        }
        guard let ctx else { throw LocalLLMError.load("context") }

        guard var tokens = LocalLLM.tokenize(vocab, LocalLLM.format(model, messages)) else { throw LocalLLMError.tokenize }
        // At most 5500 tokens, which leaves the answer its room inside the 6144: the start kept
        // (Juno's instructions and tools, without which it is lost), then the newest; what is
        // between (the oldest talk) dropped.
        if tokens.count > 5500 { tokens = Array(tokens.prefix(4600)) + Array(tokens.suffix(900)) }

        // The part that is the same at every question (the instructions, the tools: the same all
        // day): read once, kept on file, and loaded from it (a fraction of a second) when the model
        // has been freed for Whisper, instead of being read again (seconds) at each question.
        let stable = LocalLLM.stableCount(model, vocab, messages, tokens)
        var saveAt = -1
        if stable > 64 {
            let prefix = Array(tokens[0..<stable])
            if ctxTokens.isEmpty, LocalLLM.prefixOnFile(m, prefix, kvTag), loadPrefix(ctx, m, prefix) {
                ctxTokens = prefix
            } else if !(ctxTokens.count >= stable && Array(ctxTokens[0..<stable]) == prefix) {
                saveAt = stable // read now: kept on file once it is
            }
        }

        // What the context already holds of this prompt (its start, as last time): kept; the rest read.
        var keep = 0
        while keep < ctxTokens.count, keep < tokens.count - 1, ctxTokens[keep] == tokens[keep] { keep += 1 }
        let mem = llama_get_memory(ctx)
        if !llama_memory_seq_rm(mem, 0, Int32(keep), -1) {
            // A model whose memory cannot be cut back (Qwen 3.5's recurrent layers): the last
            // prompt's state when this one goes on from it (a tool's result), else the instructions
            // from file again (a fraction of a second); never all of it read anew.
            llama_memory_clear(mem, true)
            keep = 0
            if let mk = mark, mk.tokens.count > stable, mk.tokens.count < tokens.count,
               Array(tokens[0..<mk.tokens.count]) == mk.tokens {
                let set = mk.state.withUnsafeBufferPointer { p in llama_state_seq_set_data(ctx, p.baseAddress, p.count, 0) }
                if set > 0 { keep = mk.tokens.count } else { llama_memory_clear(mem, true) }
            }
            if keep == 0, stable > 64 {
                let prefix = Array(tokens[0..<stable])
                if LocalLLM.prefixOnFile(m, prefix, kvTag), loadPrefix(ctx, m, prefix) { keep = stable }
            }
        }
        if keep > 0, saveAt > 0, keep >= saveAt { saveAt = -1 }
        if keep == 0, stable > 64 { saveAt = stable }
        ctxTokens = Array(tokens[0..<keep])
        var at = keep
        do {
            while at < tokens.count {
                if dropped() { throw LocalLLMError.stopped }
                let end = at < saveAt ? saveAt : tokens.count
                let count = min(1024, end - at)
                let rc = tokens.withUnsafeMutableBufferPointer { p -> Int32 in
                    llama_decode(ctx, llama_batch_get_one(p.baseAddress! + at, Int32(count)))
                }
                if rc != 0 { throw LocalLLMError.decode }
                ctxTokens.append(contentsOf: tokens[at..<at + count])
                at += count
                if at == saveAt { savePrefix(ctx, m, Array(tokens[0..<saveAt])) }
            }
        } catch {
            // Cut short (the app sent to the background, Metal refused): nothing kept, all read again next time.
            llama_memory_clear(mem, true)
            ctxTokens = []
            mark = nil
            // Reading failed on an 8-bit talk memory: that way is put aside and never tried again,
            // and the context goes, so the next question builds a plain 16-bit one and answers.
            if case LocalLLMError.decode = error, kvTag == "q8" {
                LocalLLM.eightBitRefused = true
                llama_free(ctx)
                self.ctx = nil
                ctxTokens = []
            }
            throw error
        }

        // The state at the end of this prompt, for a model that cannot cut its memory back: the next
        // round (after a tool) starts from it. Only with memory to spare (~100 MB on the 4B).
        if llama_model_is_recurrent(model) || llama_model_is_hybrid(model) {
            mark = nil
            let size = llama_state_seq_get_size(ctx, 0)
            if size > 0, LocalLLM.room(for: size) {
                let state = [UInt8](unsafeUninitializedCapacity: size) { buf, n in
                    n = llama_state_seq_get_data(ctx, buf.baseAddress, size, 0)
                }
                if !state.isEmpty { mark = (tokens, state) }
            }
        }

        let sampler = llama_sampler_chain_init(llama_sampler_chain_default_params())
        defer { llama_sampler_free(sampler) }
        llama_sampler_chain_add(sampler, llama_sampler_init_top_k(20))
        llama_sampler_chain_add(sampler, llama_sampler_init_top_p(0.9, 1))
        llama_sampler_chain_add(sampler, llama_sampler_init_temp(0.5))
        llama_sampler_chain_add(sampler, llama_sampler_init_dist(UInt32.random(in: 1...UInt32.max)))

        var out = [UInt8]()
        var piece = [CChar](repeating: 0, count: 256)
        var n = 0
        for _ in 0..<maxTokens {
            if dropped() {
                break // asked something else: what is written so far, and the phone is free again
            }
            var token = llama_sampler_sample(sampler, ctx, -1)
            if llama_vocab_is_eog(vocab, token) { break }
            let k = llama_token_to_piece(vocab, token, &piece, Int32(piece.count), 0, false)
            if k > 0 { out.append(contentsOf: piece[0..<Int(k)].map { UInt8(bitPattern: $0) }) }
            let rc = withUnsafeMutablePointer(to: &token) { llama_decode(ctx, llama_batch_get_one($0, 1)) }
            if rc != 0 { break }
            ctxTokens.append(token)
            n += 1
            if let onPiece, n % 3 == 0 { onPiece(String(decoding: out, as: UTF8.self)) }
        }
        return String(decoding: out, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
