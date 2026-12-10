// SPDX-License-Identifier: GPL-3.0-or-later
// When the app crashes: what it was doing, written to a file, given to the app at the next start
// (Juno's page, "Debug: send the log"). A crash for lack of memory (iOS closing the app) leaves
// nothing here: then the debug log's memory lines say it.
import Foundation

private var crashFile: UnsafeMutablePointer<CChar>?

private func noteCrash(_ what: String) {
    guard let path = crashFile, let f = fopen(path, "w") else { return }
    let text = "\(Date()) \(what)\n" + Thread.callStackSymbols.joined(separator: "\n") + "\n"
    fputs(text, f)
    fclose(f)
}

enum CrashNote {
    static var url: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("last-crash.txt")
    }

    static func install() {
        _ = previousStep // the last run's, before this one writes
        try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        crashFile = strdup(url.path)
        NSSetUncaughtExceptionHandler { e in
            noteCrash("exception \(e.name.rawValue): \(e.reason ?? "")\n" + e.callStackSymbols.joined(separator: "\n"))
        }
        for sig in [SIGABRT, SIGSEGV, SIGBUS, SIGILL, SIGTRAP, SIGFPE] {
            signal(sig) { s in
                noteCrash("signal \(s)")
                signal(s, SIG_DFL)
                raise(s)
            }
        }
    }

    /// What the native side began last, and whether it ended ("… done"): kept across a crash, so a
    /// close by iOS (memory: no note) still says where it was. Written at once.
    static func step(_ what: String) {
        let f = DateFormatter()
        f.dateFormat = "HH:mm:ss"
        UserDefaults.standard.set("\(f.string(from: Date())) \(what)", forKey: "glyph.step")
    }

    /// The step of the last run (read once at start, before this run writes its own).
    static let previousStep: String = UserDefaults.standard.string(forKey: "glyph.step") ?? ""
    static func lastStep() -> String { previousStep }

    /// The last crash's note, once (then gone).
    static func take() -> String? {
        guard let text = try? String(contentsOf: url, encoding: .utf8) else { return nil }
        try? FileManager.default.removeItem(at: url)
        return text
    }
}
