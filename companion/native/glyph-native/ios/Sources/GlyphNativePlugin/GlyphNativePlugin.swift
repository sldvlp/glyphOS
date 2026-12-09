// SPDX-License-Identifier: GPL-3.0-or-later
// glyphOS companion on iPhone: the AI on the phone itself, free and offline.
//   - answers: Apple Intelligence where the iPhone has it, otherwise Qwen 2.5 run here by
//     llama.cpp (LocalLLM.swift), downloaded once;
//   - speech: the phone's own recognizer, on device; "auto" tries a few languages and keeps the
//     one it is surest of.
import Foundation
import Capacitor
import Speech
import AVFoundation
import UIKit
import MapKit
#if canImport(FoundationModels)
import FoundationModels
#endif

@objc(GlyphNativePlugin)
public class GlyphNativePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "GlyphNativePlugin"
    public let jsName = "GlyphNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "available", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "chat", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "transcribe", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "downloadModel", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deleteModel", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "notificationAccess", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openNotificationSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "searchPlaces", returnType: CAPPluginReturnPromise)
    ]

    private func appleAvailable() -> Bool {
        #if canImport(FoundationModels)
        if #available(iOS 26.0, *) {
            if case .available = SystemLanguageModel.default.availability { return true }
        }
        #endif
        return false
    }

    @objc func available(_ call: CAPPluginCall) {
        let model = LocalLLM.Model.named(call.getString("model"))
        call.resolve([
            "chat": true, // Apple's model, or Qwen here
            "apple": appleAvailable(),
            "local": LocalLLM.isDownloaded(model),
            "localModel": model.id,
            "localSize": model.size,
            "speech": SFSpeechRecognizer.authorizationStatus() != .denied,
            "notifications": false
        ])
    }

    /// messages: [{role: "system"|"user"|"assistant", content}]. Apple's model if there is one
    /// (unless "local" is asked), else Qwen.
    @objc func chat(_ call: CAPPluginCall) {
        let raw = call.getArray("messages", JSObject.self) ?? []
        var messages: [(String, String)] = raw.map { ($0["role"] as? String ?? "user", $0["content"] as? String ?? "") }
        if messages.isEmpty {
            messages = [("system", call.getString("system") ?? ""), ("user", call.getString("prompt") ?? "")]
        }
        let preferLocal = call.getBool("local") ?? false
        let model = LocalLLM.Model.named(call.getString("model"))
        #if canImport(FoundationModels)
        if #available(iOS 26.0, *), appleAvailable(), !preferLocal {
            Task {
                do {
                    let system = messages.filter { $0.0 == "system" }.map { $0.1 }.joined(separator: "\n")
                    let rest = messages.filter { $0.0 != "system" }
                    let prompt = rest.map { "\($0.0 == "user" ? "User" : "Assistant"): \($0.1)" }.joined(separator: "\n")
                    let session = LanguageModelSession(instructions: system)
                    let answer = try await session.respond(to: prompt)
                    call.resolve(["text": answer.content, "by": "apple"])
                } catch {
                    call.reject("Apple's model: \(error.localizedDescription)")
                }
            }
            return
        }
        #endif
        guard LocalLLM.isDownloaded(model) else {
            call.reject("The on-phone model is not downloaded yet: Settings > Intelligence > Download")
            return
        }
        let maxTokens = call.getInt("maxTokens") ?? 400
        // Metal while the app is on screen (fast); the CPU with the phone locked (Metal is refused then).
        let active = { UIApplication.shared.applicationState == .active }
        let gpu = Thread.isMainThread ? active() : DispatchQueue.main.sync(execute: active)
        Task.detached(priority: .userInitiated) {
            do {
                let text = try await LocalLLM.shared.generate(model: model, messages: messages, maxTokens: maxTokens, gpu: gpu)
                call.resolve(["text": text, "by": "local"])
            } catch {
                call.reject("on-phone model: \(error.localizedDescription)")
            }
        }
    }

    @objc func downloadModel(_ call: CAPPluginCall) {
        let model = LocalLLM.Model.named(call.getString("model"))
        if LocalLLM.isDownloaded(model) {
            call.resolve(["done": true])
            return
        }
        LocalLLM.download(model, progress: { [weak self] fraction in
            self?.notifyListeners("modelProgress", data: ["fraction": fraction, "model": model.id])
        }, done: { error in
            if let error = error {
                call.reject("download: \(error.localizedDescription)")
            } else {
                call.resolve(["done": true])
            }
        })
    }

    @objc func deleteModel(_ call: CAPPluginCall) {
        LocalLLM.delete(LocalLLM.Model.named(call.getString("model")))
        call.resolve()
    }

    // ── speech ──────────────────────────────────────────────────────────────────

    /// language: a locale ("it-IT"), or "auto:it-IT,en-US,..." to try each and keep the surest.
    @objc func transcribe(_ call: CAPPluginCall) {
        guard let b64 = call.getString("wav"), let data = Data(base64Encoded: b64) else {
            call.reject("no audio")
            return
        }
        let language = call.getString("language") ?? "it-IT"
        let candidates: [String]
        if language.hasPrefix("auto") {
            let list = language.split(separator: ":", maxSplits: 1).dropFirst().first.map(String.init) ?? ""
            candidates = list.split(separator: ",").map { String($0) }.filter { !$0.isEmpty }
        } else {
            candidates = [language]
        }
        SFSpeechRecognizer.requestAuthorization { status in
            guard status == .authorized else {
                call.reject("speech recognition is not allowed: Settings > glyphOS")
                return
            }
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("glyphos-\(UUID().uuidString).wav")
            do { try data.write(to: url) } catch {
                call.reject("could not keep the audio")
                return
            }
            Task {
                // Every candidate language at once (not one after the other: the words come sooner).
                // Several ("auto"): one quick try each (the phone's model, else Apple's servers), the
                // surest kept, the first (the likeliest: the last heard, the user's own) a little
                // favoured; if that one heard nothing, every way for it before giving up on it.
                let list = candidates.isEmpty ? ["en-US"] : candidates
                let quick = list.count > 1
                var found: [(text: String, language: String, confidence: Float, index: Int)] = []
                var why: [String] = []
                await withTaskGroup(of: (String, String, Float, String, Int).self) { group in
                    for (i, locale) in list.enumerated() {
                        group.addTask {
                            let (text, conf, failures) = quick
                                ? await Self.recognizeQuick(url: url, locale: locale)
                                : await Self.recognizeAny(url: url, locale: locale)
                            return (text, locale, conf, failures, i)
                        }
                    }
                    for await r in group {
                        if r.0.isEmpty { if !r.3.isEmpty { why.append(r.3) }; continue }
                        found.append((r.0, r.1, r.2, r.4))
                    }
                }
                if quick, !found.contains(where: { $0.index == 0 }) {
                    let (text, conf, failures) = await Self.recognizeAny(url: url, locale: list[0])
                    if !text.isEmpty { found.append((text, list[0], conf, 0)) } else if !failures.isEmpty { why.append(failures) }
                }
                let best = found.max { ($0.confidence + ($0.index == 0 ? 0.08 : 0)) < ($1.confidence + ($1.index == 0 ? 0.08 : 0)) }
                try? FileManager.default.removeItem(at: url)
                var out: [String: Any] = ["text": best?.text ?? "", "language": best.map { String($0.language.prefix(2)) } ?? ""]
                if best == nil, !why.isEmpty { out["error"] = why.joined(separator: "; ") }
                call.resolve(out)
            }
        }
    }

    /// One language, one try: the phone's own model when it has the language, Apple's servers otherwise.
    private static func recognizeQuick(url: URL, locale: String) async -> (String, Float, String) {
        let onDevice = SFSpeechRecognizer(locale: Locale(identifier: locale))?.supportsOnDeviceRecognition ?? false
        switch await recognize(url: url, locale: locale, onDevice: onDevice, plain: false) {
        case .success(let r): return (r.text, r.confidence, "")
        case .failure(let e): return ("", 0, e.text)
        }
    }

    /// One language, every way the phone has, until one hears words: its on-device model; Apple's
    /// servers; the same without the hints and punctuation (some languages refuse them); iOS 26's
    /// SpeechTranscriber (its own models, downloaded once per language). What went wrong, if all
    /// failed: so the glasses say why, not just "I heard nothing".
    private static func recognizeAny(url: URL, locale: String) async -> (String, Float, String) {
        var failures: [String] = []
        for (onDevice, plain) in [(true, false), (false, false), (false, true)] {
            switch await recognize(url: url, locale: locale, onDevice: onDevice, plain: plain) {
            case .success(let r) where !r.text.isEmpty: return (r.text, r.confidence, "")
            case .success: break
            case .failure(let e): failures.append(e.text)
            }
        }
        #if canImport(FoundationModels) // the iOS 26 SDK, which has SpeechTranscriber too
        if #available(iOS 26.0, *) {
            do {
                let text = try await transcribe26(url: url, locale: locale)
                if !text.isEmpty { return (text, 0.5, "") }
            } catch {
                failures.append("transcriber: \(error.localizedDescription)")
            }
        }
        #endif
        var seen = Set<String>()
        return ("", 0, failures.filter { seen.insert($0).inserted }.joined(separator: ", "))
    }

    #if canImport(FoundationModels)
    @available(iOS 26.0, *)
    private static func transcribe26(url: URL, locale: String) async throws -> String {
        guard let supported = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: locale)) else {
            throw Failure(text: "\(locale) not supported")
        }
        let transcriber = SpeechTranscriber(locale: supported, transcriptionOptions: [], reportingOptions: [], attributeOptions: [])
        if let install = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
            try await install.downloadAndInstall()
        }
        let analyzer = SpeechAnalyzer(modules: [transcriber])
        let collect = Task { () throws -> String in
            var text = ""
            for try await r in transcriber.results where r.isFinal {
                text += String(r.text.characters)
            }
            return text
        }
        let file = try AVAudioFile(forReading: url)
        if let last = try await analyzer.analyzeSequence(from: file) {
            try await analyzer.finalizeAndFinish(through: last)
        } else {
            await analyzer.cancelAndFinishNow()
        }
        return try await collect.value.trimmingCharacters(in: .whitespacesAndNewlines)
    }
    #endif

    struct Failure: Error { let text: String }

    /// Words the assistant hears often: they tip the recognizer ("timer", not "mini timer").
    private static let hints = ["timer", "minuti", "minuto", "secondi", "ore", "meteo", "che tempo fa", "domani", "dopodomani",
                                "settimana", "promemoria", "calendario", "appuntamento", "naviga", "portami", "note", "glyphOS",
                                "minutes", "weather", "reminder", "tomorrow"]

    private static func recognize(url: URL, locale: String, onDevice: Bool, plain: Bool) async -> Result<(text: String, confidence: Float), Failure> {
        let way = onDevice ? "on device" : "server"
        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: locale)) else {
            return .failure(Failure(text: "\(locale): no recognizer"))
        }
        guard recognizer.isAvailable else { return .failure(Failure(text: "\(locale) \(way): not available")) }
        if onDevice && !recognizer.supportsOnDeviceRecognition { return .failure(Failure(text: "\(locale): no on-device model")) }
        let request = SFSpeechURLRecognitionRequest(url: url)
        request.shouldReportPartialResults = false
        request.requiresOnDeviceRecognition = onDevice
        if !plain {
            request.taskHint = .dictation
            request.contextualStrings = hints
            if #available(iOS 16, *) { request.addsPunctuation = true }
        }
        return await withCheckedContinuation { (cont: CheckedContinuation<Result<(text: String, confidence: Float), Failure>, Never>) in
            var done = false
            recognizer.recognitionTask(with: request) { result, error in
                if done { return }
                if let result = result, result.isFinal {
                    done = true
                    let segs = result.bestTranscription.segments
                    let conf = segs.isEmpty ? 0 : segs.map { $0.confidence }.reduce(0, +) / Float(segs.count)
                    cont.resume(returning: .success((result.bestTranscription.formattedString, conf)))
                } else if let error = error {
                    done = true
                    let e = error as NSError
                    // 1110: "no speech detected" (nothing said): not a failure, nothing heard.
                    if e.code == 1110 { cont.resume(returning: .success(("", 0))); return }
                    cont.resume(returning: .failure(Failure(text: "\(locale) \(way): \(e.localizedDescription) (\(e.code))")))
                }
            }
        }
    }

    // iPhone apps cannot read other apps' notifications.
    @objc func notificationAccess(_ call: CAPPluginCall) {
        call.resolve(["granted": false, "supported": false])
    }

    @objc func openNotificationSettings(_ call: CAPPluginCall) {
        call.resolve()
    }

    /// Apple Maps' search: what is typed (a shop, a station, "viale ranzoni 5"), near a point.
    /// Answers places with a name, the street and number and the town, and where they are.
    @objc func searchPlaces(_ call: CAPPluginCall) {
        let query = call.getString("query") ?? ""
        if query.trimmingCharacters(in: .whitespaces).count < 2 {
            call.resolve(["places": []])
            return
        }
        let request = MKLocalSearch.Request()
        request.naturalLanguageQuery = query
        request.resultTypes = [.address, .pointOfInterest]
        if let lat = call.getDouble("lat"), let lon = call.getDouble("lon") {
            request.region = MKCoordinateRegion(center: CLLocationCoordinate2D(latitude: lat, longitude: lon),
                                                latitudinalMeters: 40_000, longitudinalMeters: 40_000)
        }
        DispatchQueue.main.async {
            MKLocalSearch(request: request).start { response, _ in
                let places: [[String: Any]] = (response?.mapItems ?? []).prefix(8).map { item in
                    let p = item.placemark
                    let street = [p.thoroughfare, p.subThoroughfare].compactMap { $0 }.joined(separator: " ")
                    let name = item.name ?? (street.isEmpty ? (p.locality ?? query) : street)
                    let detail = [name == street ? nil : street, p.locality]
                        .compactMap { $0 }.filter { !$0.isEmpty && $0 != name }.joined(separator: ", ")
                    return ["name": name, "detail": detail, "lat": p.coordinate.latitude, "lon": p.coordinate.longitude]
                }
                call.resolve(["places": places])
            }
        }
    }
}
