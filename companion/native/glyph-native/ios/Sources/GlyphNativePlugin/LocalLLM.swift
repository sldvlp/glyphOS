// SPDX-License-Identifier: GPL-3.0-or-later
// Qwen 2.5 on the iPhone, by llama.cpp (its xcframework, fetched by scripts/companion.sh): the
// assistant and the translator with no network and no account. The model is downloaded once
// (Hugging Face, Qwen's own GGUF) into Application Support. It runs on the CPU: Metal is not
// allowed with the phone locked, and the glasses' apps go on then.
import Foundation
import llama

enum LocalLLMError: LocalizedError {
    case load(String), decode, tokenize
    var errorDescription: String? {
        switch self {
        case .load(let why): return "could not load the model (\(why))"
        case .decode: return "the model stopped"
        case .tokenize: return "the text could not be read"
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

    static func download(_ m: Model, progress: @escaping (Double) -> Void, done: @escaping (Error?) -> Void) {
        let d = Downloader(model: m, progress: progress, done: done)
        downloads.append(d)
        d.start()
    }

    final class Downloader: NSObject, URLSessionDownloadDelegate {
        let model: Model
        let progress: (Double) -> Void
        let done: (Error?) -> Void
        var lastSaid = 0.0

        init(model: Model, progress: @escaping (Double) -> Void, done: @escaping (Error?) -> Void) {
            self.model = model
            self.progress = progress
            self.done = done
        }

        func start() {
            let session = URLSession(configuration: .default, delegate: self, delegateQueue: nil)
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

    func generate(model m: Model, messages: [(String, String)], maxTokens: Int, gpu: Bool) throws -> String {
        let model = try load(m, gpu: gpu)
        let vocab = llama_model_get_vocab(model)
        var cparams = llama_context_default_params()
        cparams.n_ctx = 4096
        cparams.n_batch = 512
        let threads = Int32(max(2, min(6, ProcessInfo.processInfo.activeProcessorCount - 1)))
        cparams.n_threads = threads
        cparams.n_threads_batch = threads
        // A context for each answer: nothing left over from the last one.
        guard let ctx = llama_init_from_model(model, cparams) else { throw LocalLLMError.load("context") }
        defer { llama_free(ctx) }

        let text = LocalLLM.format(model, messages)
        let utf8 = Array(text.utf8CString)
        let needed = -llama_tokenize(vocab, utf8, Int32(utf8.count - 1), nil, 0, true, true)
        guard needed > 0 else { throw LocalLLMError.tokenize }
        var tokens = [llama_token](repeating: 0, count: Int(needed))
        let n = llama_tokenize(vocab, utf8, Int32(utf8.count - 1), &tokens, needed, true, true)
        guard n > 0 else { throw LocalLLMError.tokenize }
        // The last 3500 tokens at most (the system prompt first, then the newest).
        if tokens.count > 3500 { tokens = Array(tokens.suffix(3500)) }

        // The prompt, in batches.
        var at = 0
        while at < tokens.count {
            let count = min(512, tokens.count - at)
            let rc = tokens.withUnsafeMutableBufferPointer { p -> Int32 in
                llama_decode(ctx, llama_batch_get_one(p.baseAddress! + at, Int32(count)))
            }
            if rc != 0 { throw LocalLLMError.decode }
            at += count
        }

        let sampler = llama_sampler_chain_init(llama_sampler_chain_default_params())
        defer { llama_sampler_free(sampler) }
        llama_sampler_chain_add(sampler, llama_sampler_init_top_k(40))
        llama_sampler_chain_add(sampler, llama_sampler_init_top_p(0.9, 1))
        llama_sampler_chain_add(sampler, llama_sampler_init_temp(0.5))
        llama_sampler_chain_add(sampler, llama_sampler_init_dist(UInt32.random(in: 1...UInt32.max)))

        var out = [UInt8]()
        var piece = [CChar](repeating: 0, count: 256)
        for _ in 0..<maxTokens {
            var token = llama_sampler_sample(sampler, ctx, -1)
            if llama_vocab_is_eog(vocab, token) { break }
            let k = llama_token_to_piece(vocab, token, &piece, Int32(piece.count), 0, false)
            if k > 0 { out.append(contentsOf: piece[0..<Int(k)].map { UInt8(bitPattern: $0) }) }
            let rc = withUnsafeMutablePointer(to: &token) { llama_decode(ctx, llama_batch_get_one($0, 1)) }
            if rc != 0 { break }
        }
        return String(decoding: out, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
