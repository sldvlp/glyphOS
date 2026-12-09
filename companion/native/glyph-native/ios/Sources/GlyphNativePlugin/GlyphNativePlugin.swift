// SPDX-License-Identifier: GPL-3.0-or-later
// glyphOS companion on iPhone: the AI on the phone itself, free and offline.
//   - answers: Apple Intelligence where the iPhone has it, otherwise Qwen 2.5 run here by
//     llama.cpp (LocalLLM.swift), downloaded once;
//   - speech: the phone's own recognizer, on device; "auto" tries a few languages and keeps the
//     one it is surest of.
import Foundation
import Capacitor
import Speech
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
                var best: (text: String, language: String, confidence: Float)? = nil
                await withTaskGroup(of: (String, String, Float)?.self) { group in
                    for locale in candidates.isEmpty ? ["en-US"] : candidates {
                        group.addTask {
                            // On the phone first; nothing (the language's on-device model missing or
                            // weak, as Italian often is): Apple's servers, which know it well.
                            var r = await Self.recognize(url: url, locale: locale, onDevice: true)
                            if r == nil || r!.text.isEmpty { r = await Self.recognize(url: url, locale: locale, onDevice: false) }
                            guard let r = r, !r.text.isEmpty else { return nil }
                            return (r.text, locale, r.confidence)
                        }
                    }
                    for await r in group {
                        if let r = r, best == nil || r.2 > best!.confidence { best = (r.0, r.1, r.2) }
                    }
                }
                try? FileManager.default.removeItem(at: url)
                call.resolve(["text": best?.text ?? "", "language": best.map { String($0.language.prefix(2)) } ?? ""])
            }
        }
    }

    /// Words the assistant hears often: they tip the recognizer ("timer", not "mini timer").
    private static let hints = ["timer", "minuti", "minuto", "secondi", "ore", "meteo", "che tempo fa", "domani", "dopodomani",
                                "settimana", "promemoria", "calendario", "appuntamento", "naviga", "portami", "note", "glyphOS",
                                "minutes", "weather", "reminder", "tomorrow"]

    private static func recognize(url: URL, locale: String, onDevice: Bool) async -> (text: String, confidence: Float)? {
        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: locale)), recognizer.isAvailable else {
            return nil
        }
        if onDevice && !recognizer.supportsOnDeviceRecognition { return nil }
        let request = SFSpeechURLRecognitionRequest(url: url)
        request.shouldReportPartialResults = false
        request.requiresOnDeviceRecognition = onDevice
        request.taskHint = .dictation
        request.contextualStrings = hints
        if #available(iOS 16, *) { request.addsPunctuation = true }
        return await withCheckedContinuation { (cont: CheckedContinuation<(text: String, confidence: Float)?, Never>) in
            var done = false
            recognizer.recognitionTask(with: request) { result, error in
                if done { return }
                if let result = result, result.isFinal {
                    done = true
                    let segs = result.bestTranscription.segments
                    let conf = segs.isEmpty ? 0 : segs.map { $0.confidence }.reduce(0, +) / Float(segs.count)
                    cont.resume(returning: (result.bestTranscription.formattedString, conf))
                } else if error != nil {
                    done = true
                    cont.resume(returning: nil) // "no speech" is not a failure: nothing was said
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
