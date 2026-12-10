// SPDX-License-Identifier: GPL-3.0-or-later
// glyphOS companion on iPhone: the AI on the phone itself, free and offline.
//   - answers: Apple Intelligence where the iPhone has it, otherwise Qwen 2.5 run here by
//     llama.cpp (LocalLLM.swift), downloaded once;
//   - speech: Whisper large-v3-turbo on the phone (Whisper.swift), glyphOS's own; not Apple's.
import Foundation
import os
import Capacitor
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
        CAPPluginMethod(name: "searchPlaces", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "whisperStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "whisperDownload", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "whisperDelete", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shareFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "lastCrash", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "copyText", returnType: CAPPluginReturnPromise)
    ]

    /// Text to the clipboard, natively: the web page's clipboard refuses once the tap is a few
    /// seconds old (the debug log waits for the arms' logs), and nothing was copied.
    @objc func copyText(_ call: CAPPluginCall) {
        let text = call.getString("text") ?? ""
        DispatchQueue.main.async {
            UIPasteboard.general.string = text
            call.resolve(["length": text.count])
        }
    }

    /// A file the app made (the last audio Juno heard), to the share sheet: AirDrop, Files, Messages.
    @objc func shareFile(_ call: CAPPluginCall) {
        guard let b64 = call.getString("data"), let data = Data(base64Encoded: b64) else { call.reject("no data"); return }
        let name = call.getString("name") ?? "glyphos-file"
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(name)
        do { try data.write(to: url) } catch { call.reject(error.localizedDescription); return }
        DispatchQueue.main.async {
            guard let vc = self.bridge?.viewController else { call.reject("no view"); return }
            let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
            sheet.popoverPresentationController?.sourceView = vc.view
            vc.present(sheet, animated: true)
            call.resolve()
        }
    }

    override public func load() {
        CrashNote.install() // a crash leaves a note, for the next start (CrashNote.swift)
    }

    /// What the app was doing when it last crashed (once), for the debug log.
    @objc func lastCrash(_ call: CAPPluginCall) {
        call.resolve(["text": CrashNote.take() ?? "", "step": CrashNote.lastStep()])
    }

    // ── Whisper, glyphOS's own recognizer (Whisper.swift) ─────────────────────

    @objc func whisperStatus(_ call: CAPPluginCall) {
        let w = LocalWhisper.shared
        // Downloaded but not in memory yet: prepared now, in the background (the app polls).
        // A load that failed (the app went to the background while loading): tried again.
        if w.isDownloaded, !w.isReady, !w.isPreparing { Task { await w.prepare() } }
        var out: [String: Any] = ["downloaded": w.isDownloaded, "downloading": w.isDownloading, "ready": w.isReady,
                                  "preparing": w.isDownloaded && !w.isReady,
                                  "model": LocalWhisper.variant, "size": LocalWhisper.size]
        if let e = w.prepareError { out["error"] = e }
        out["seconds"] = w.preparingFor
        out["expected"] = w.expectedSeconds
        // What iOS still lets the app take, in MB (it closes the app at 0): for the debug log.
        out["memFree"] = Int(os_proc_available_memory() / 1_048_576)
        // The Neural Engine: compiled for it (once, in the background), and in use now.
        out["ane"] = LocalWhisper.aneReady
        out["aneUsed"] = w.usingAne
        call.resolve(out)
    }

    @objc func whisperDownload(_ call: CAPPluginCall) {
        Task {
            do {
                try await LocalWhisper.shared.download { [weak self] fraction in
                    self?.notifyListeners("whisperProgress", data: ["fraction": fraction])
                }
                // Downloaded: made ready before saying so (part of the download, for the user: no
                // second wait afterwards).
                await LocalWhisper.shared.prepare()
                call.resolve(["done": true])
            } catch {
                call.reject("Whisper: \(error.localizedDescription)")
            }
        }
    }

    @objc func whisperDelete(_ call: CAPPluginCall) {
        Task {
            await LocalWhisper.shared.delete()
            call.resolve()
        }
    }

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
            "speech": true, // Whisper, downloaded from Settings (Whisper.swift)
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
        let size = messages.reduce(0) { $0 + $1.1.count }
        Task.detached(priority: .userInitiated) {
            CrashNote.step("model: \(size) characters asked")
            defer { CrashNote.step("model done") }
            // Going on if the app leaves the screen (iOS gives it some time; the Bluetooth background
            // mode keeps the app alive): on the CPU then, since Metal is refused in the background.
            let bg = await MainActor.run { UIApplication.shared.beginBackgroundTask(withName: "juno") }
            defer { Task { @MainActor in UIApplication.shared.endBackgroundTask(bg) } }
            do {
                // The answer as it is written: the app shows it on the lenses at once.
                let text = try await LocalLLM.shared.generate(model: model, messages: messages, maxTokens: maxTokens, gpu: gpu,
                                                              piece: { [weak self] t in self?.notifyListeners("chatPiece", data: ["text": t]) })
                call.resolve(["text": text, "by": "local"])
            } catch {
                let onScreen = await MainActor.run { UIApplication.shared.applicationState == .active }
                if gpu && !onScreen {
                    do {
                        let text = try await LocalLLM.shared.generate(model: model, messages: messages, maxTokens: maxTokens, gpu: false)
                        call.resolve(["text": text, "by": "local"])
                        return
                    } catch {}
                }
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

    /// Speech to text: glyphOS's own recognizer, Whisper on the phone (Whisper.swift), and nothing
    /// else (not Apple's). language: "it-IT" (that language first), or "auto…"/"quick:auto…" (any:
    /// Whisper finds it). Not downloaded: says so (Settings → Intelligence → Who listens).
    @objc func transcribe(_ call: CAPPluginCall) {
        guard let b64 = call.getString("wav"), let data = Data(base64Encoded: b64) else {
            call.reject("no audio")
            return
        }
        guard LocalWhisper.shared.isDownloaded else {
            call.resolve(["text": "", "language": "", "error": "Whisper is not downloaded: Settings, Intelligence, Who listens, Download"])
            return
        }
        // What is shown while listening: only once Whisper is in memory (never making the sentence wait).
        if (call.getString("language") ?? "").hasPrefix("quick:"), !LocalWhisper.shared.isReady {
            call.resolve(["text": "", "language": ""])
            return
        }
        let quick = (call.getString("language") ?? "").hasPrefix("quick:") // what is shown while listening
        let asked = (call.getString("language") ?? "").replacingOccurrences(of: "quick:", with: "")
        let code: String? = asked.isEmpty || asked.hasPrefix("auto") ? nil : String(asked.prefix(2)).lowercased()
        let samples = LocalWhisper.samples(fromWav: data)
        Task {
            do {
                // The phone's model out of memory first, when the two do not fit together (on the GPU they
                // were too much: iOS closed the app). Whisper on the Neural Engine with room to spare:
                // it stays, and answers without loading again (a second or two less each question).
                if await LocalLLM.shared.isLoaded, !LocalWhisper.shared.roomBeside {
                    CrashNote.step("model released for whisper")
                    await LocalLLM.shared.release()
                }
                CrashNote.step("whisper: \(samples.count / 16000) s of sound, \(code ?? "any")")
                let r = try await LocalWhisper.shared.transcribe(samples, language: code)
                CrashNote.step("whisper done")
                // The model back in memory now, while the app reads the words (not when it asks).
                if !quick { // the sentence, not what is shown while still listening
                    let screen = await MainActor.run { UIApplication.shared.applicationState == .active }
                    Task.detached(priority: .userInitiated) { await LocalLLM.shared.preload(gpu: screen) }
                }
                call.resolve(["text": r.text, "language": String(r.language.prefix(2)), "by": "whisper"])
            } catch {
                call.resolve(["text": "", "language": "", "error": "Whisper: \(error.localizedDescription)"])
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
