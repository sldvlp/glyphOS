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
import CoreLocation
import Network
#if canImport(Translation)
import Translation
#endif
import Network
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
        CAPPluginMethod(name: "copyText", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "onScreen", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openPhoneApp", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openDirections", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopChat", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "onWifi", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "keepAlive", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "translate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "lanOpen", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "lanSend", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "lanClose", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "wake", returnType: CAPPluginReturnPromise)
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
        out["aneWhy"] = w.aneWhy
        out["aneTries"] = w.aneTries
        // What iOS still lets the app take, in MB (it closes the app at 0): for the debug log.
        out["memFree"] = Int(os_proc_available_memory() / 1_048_576)
        // The Neural Engine: compiled for it (once, in the background), in use now, and what it is
        // doing right now ("" ready, "loading", "ane": the one-off compiling).
        out["ane"] = LocalWhisper.aneReady
        out["aneUsed"] = w.usingAne
        out["stage"] = w.stage
        call.resolve(out)
    }

    /// On Wi-Fi, and not a connection the user pays by the megabyte: what the app's own first-run
    /// download waits for (Whisper's download goes through WhisperKit, which has no setting for it).
    static func onWifi(timeout: TimeInterval = 3) -> Bool {
        let monitor = NWPathMonitor()
        let sem = DispatchSemaphore(value: 0)
        var answered = false, wifi = false
        monitor.pathUpdateHandler = { path in
            if answered { return }
            answered = true
            wifi = path.status == .satisfied && !path.isExpensive && !path.isConstrained
            sem.signal()
        }
        monitor.start(queue: DispatchQueue(label: "glyph.net"))
        _ = sem.wait(timeout: .now() + timeout)
        monitor.cancel()
        return wifi
    }

    @objc func whisperDownload(_ call: CAPPluginCall) {
        if call.getBool("wifiOnly") ?? false, !Self.onWifi() {
            call.reject("waiting for Wi-Fi")
            return
        }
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

    /// Another app on the phone, opened by Juno ("aprimi WhatsApp"): by the address its maker gave
    /// it. The app that is not there simply does not open, and Juno says so.
    static let schemes: [String: String] = [
        "whatsapp": "whatsapp://", "telegram": "tg://", "signal": "sgnl://",
        "instagram": "instagram://", "tiktok": "snssdk1128://", "facebook": "fb://",
        "messenger": "fb-messenger://", "x": "twitter://", "twitter": "twitter://",
        "youtube": "youtube://", "netflix": "nflx://", "spotify": "spotify://",
        "music": "music://", "podcasts": "podcasts://", "photos": "photos-redirect://",
        "maps": "maps://", "google maps": "comgooglemaps://", "waze": "waze://",
        "mail": "message://", "gmail": "googlegmail://", "outlook": "ms-outlook://",
        "messages": "sms:", "phone": "tel:", "facetime": "facetime:",
        "calendar": "calshow://", "notes": "mobilenotes://", "reminders": "x-apple-reminderkit://",
        "safari": "http://apple.com", "chrome": "googlechrome://", "shortcuts": "shortcuts://",
        "settings": "App-prefs:", "wallet": "shoebox://", "strava": "strava://",
        "amazon": "com.amazon.mobile.shopping://", "uber": "uber://", "booking": "booking://",
        "slack": "slack://", "discord": "discord://", "linkedin": "linkedin://",
        "chatgpt": "chatgpt://", "claude": "claude://",
    ]

    @objc func openPhoneApp(_ call: CAPPluginCall) {
        let asked = (call.getString("name") ?? "").trimmingCharacters(in: .whitespaces).lowercased()
        guard !asked.isEmpty else { call.resolve(["opened": false]); return }
        // Its known address, else the name itself as one ("fantastical" -> "fantastical://").
        let plain = asked.replacingOccurrences(of: " ", with: "")
        let tries = [Self.schemes[asked], Self.schemes[plain], "\(plain)://"].compactMap { $0 }
        DispatchQueue.main.async {
            func attempt(_ i: Int) {
                guard i < tries.count, let url = URL(string: tries[i]) else {
                    call.resolve(["opened": false])
                    return
                }
                UIApplication.shared.open(url, options: [:]) { ok in
                    if ok { call.resolve(["opened": true]) } else { attempt(i + 1) }
                }
            }
            attempt(0)
        }
    }

    /// On Wi-Fi now: the app asks before the gigabytes of setting up, which never go over the
    /// phone's own data.
    @objc func onWifi(_ call: CAPPluginCall) {
        call.resolve(["value": Self.onWifi()])
    }

    /// A sentence from one language into another by the iPhone's own translator (Apple's, on the
    /// phone, no network): at once, where the language model takes seconds. status: "ok";
    /// "download" (the pair is one the iPhone translates, its languages not downloaded yet:
    /// Settings, Apps, Translate); "unsupported"; "unavailable" (an iOS before 26); "error".
    @objc func translate(_ call: CAPPluginCall) {
        let text = call.getString("text") ?? ""
        let from = call.getString("from") ?? ""
        let to = call.getString("to") ?? ""
        #if canImport(Translation)
        if #available(iOS 26.0, *) {
            Task {
                do {
                    let src = Locale.Language(identifier: from), dst = Locale.Language(identifier: to)
                    let status = await LanguageAvailability().status(from: src, to: dst)
                    guard status == .installed else {
                        call.resolve(["text": "", "status": status == .supported ? "download" : "unsupported"])
                        return
                    }
                    let session = TranslationSession(installedSource: src, target: dst)
                    let r = try await session.translate(text)
                    call.resolve(["text": r.targetText, "status": "ok"])
                } catch {
                    call.resolve(["text": "", "status": "error", "error": error.localizedDescription])
                }
            }
            return
        }
        #endif
        call.resolve(["text": "", "status": "unavailable"])
    }

    // ── things on the home network (the television) ─────────────────────────────────────────
    /// A WebSocket to something on the home network that signs its own certificate (an LG
    /// television does): the page's own WebSocket refuses those. What it says comes as "lan"
    /// events: { id, text }, and { id, closed, error } at the end.
    @objc func lanOpen(_ call: CAPPluginCall) {
        guard let u = URL(string: call.getString("url") ?? ""), let host = u.host, LanSockets.local(host) else {
            call.reject("not an address on the home network")
            return
        }
        LanSockets.shared.emit = { [weak self] d in self?.notifyListeners("lan", data: d) }
        call.resolve(["id": LanSockets.shared.open(u)])
    }

    @objc func lanSend(_ call: CAPPluginCall) {
        LanSockets.shared.send(call.getInt("id") ?? 0, call.getString("text") ?? "") { e in
            if let e { call.reject(e.localizedDescription) } else { call.resolve() }
        }
    }

    @objc func lanClose(_ call: CAPPluginCall) {
        LanSockets.shared.close(call.getInt("id") ?? 0)
        call.resolve()
    }

    /// Wake-on-LAN: the "magic packet" (six 0xFF, the MAC sixteen times) to the device's own
    /// address and to everybody on the network, for a television that is off to turn on.
    @objc func wake(_ call: CAPPluginCall) {
        let host = call.getString("host") ?? ""
        let mac = (call.getString("mac") ?? "").split(whereSeparator: { $0 == ":" || $0 == "-" }).compactMap { UInt8($0, radix: 16) }
        guard mac.count == 6 else { call.reject("not a MAC address"); return }
        var packet = Data(repeating: 0xFF, count: 6)
        for _ in 0..<16 { packet.append(contentsOf: mac) }
        var parts = host.split(separator: ".").map(String.init)
        var targets = [host]
        if parts.count == 4 { parts[3] = "255"; targets.append(parts.joined(separator: ".")) }
        for t in targets where !t.isEmpty {
            let c = NWConnection(host: NWEndpoint.Host(t), port: 9, using: .udp)
            c.start(queue: .global())
            c.send(content: packet, completion: .contentProcessed { _ in
                DispatchQueue.global().asyncAfter(deadline: .now() + 1) { c.cancel() }
            })
        }
        call.resolve()
    }

    /// The phone locked, in a pocket: iOS keeps the app going while it follows the position. See
    /// KeepAlive for why this is not the location plugin's watcher.
    @objc func keepAlive(_ call: CAPPluginCall) {
        KeepAlive.shared.set(call.getBool("on") ?? false)
        call.resolve()
    }

    /// Drop what the model is writing: the user asked something else, and the answer nobody wants
    /// must not hold the phone (a question could wait minutes behind the one before it).
    @objc func stopChat(_ call: CAPPluginCall) {
        LocalLLM.stop()
        call.resolve()
    }

    /// The way to a place, in the phone's Maps: the glasses show the turns, but Maps knows the
    /// trains and the buses, which glyphOS's own routing does not.
    @objc func openDirections(_ call: CAPPluginCall) {
        guard let lat = call.getDouble("lat"), let lon = call.getDouble("lon") else {
            call.resolve(["opened": false])
            return
        }
        // Apple Maps: d drive, w walk, r public transport (and bikes, which it routes as walking).
        let flag = ["car": "d", "foot": "w", "bike": "w", "transit": "r"][call.getString("mode") ?? "car"] ?? "d"
        let name = (call.getString("name") ?? "").addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
        let url = URL(string: "maps://?daddr=\(lat),\(lon)&dirflg=\(flag)" + (name.isEmpty ? "" : "&q=\(name)"))
        DispatchQueue.main.async {
            guard let url else { call.resolve(["opened": false]); return }
            UIApplication.shared.open(url, options: [:]) { ok in call.resolve(["opened": ok]) }
        }
    }

    /// On screen right now (Metal, and the larger model): what the app asks before each question.
    @objc func onScreen(_ call: CAPPluginCall) {
        let active = { UIApplication.shared.applicationState == .active }
        call.resolve(["onScreen": Thread.isMainThread ? active() : DispatchQueue.main.sync(execute: active)])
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
        let maxTokens = call.getInt("maxTokens") ?? 400
        let fallback = call.getString("fallback")
        // Either the one asked for or the one to fall back on: with only the other of the two on
        // the phone this used to refuse outright, because the check ran before the falling back.
        // It says which it looked for and where, so a refusal can be read rather than guessed at.
        let other = fallback.map { LocalLLM.Model.named($0) }
        guard LocalLLM.isDownloaded(model) || (other.map { LocalLLM.isDownloaded($0) } ?? false) else {
            let where1 = LocalLLM.path(model).lastPathComponent
            let where2 = other.map { LocalLLM.path($0).lastPathComponent } ?? "none"
            CrashNote.step("model: neither \(where1) nor \(where2) is on the phone")
            call.reject("The on-phone model is not downloaded yet (looked for \(where1), and \(where2)): Settings > Intelligence > Download")
            return
        }
        // Metal while the app is on screen (fast); the CPU otherwise — the phone in a pocket, or the
        // user on another app — where Metal is refused. The app is told which, so it can ask the
        // smaller model there (the larger one on the processor alone takes minutes).
        let active = { UIApplication.shared.applicationState == .active }
        let gpu = Thread.isMainThread ? active() : DispatchQueue.main.sync(execute: active)
        let size = messages.reduce(0) { $0 + $1.1.count }
        Task.detached(priority: .userInitiated) {
            // The one it asked for only when the memory is there for it: otherwise the smaller
            // model, which answers, where the larger one would have the app closed mid-answer.
            var model = model
            // Not on the phone, or no memory for it: the other one, which is.
            let here = LocalLLM.isDownloaded(model)
            let roomForIt = await LocalLLM.shared.fits(model)
            if !here || !roomForIt, let name = fallback, name != model.id {
                let small = LocalLLM.Model.named(name)
                let roomForSmall = await LocalLLM.shared.fits(small)
                if LocalLLM.isDownloaded(small), roomForSmall {
                    CrashNote.step(here ? "model: too little memory for the larger one: the smaller one asked"
                                        : "model: \(LocalLLM.path(model).lastPathComponent) is not on the phone: the other one asked")
                    model = small
                }
            }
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
            } catch LocalLLMError.stopped {
                call.resolve(["text": "", "by": "local", "stopped": true])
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
        LocalLLM.download(model, wifiOnly: call.getBool("wifiOnly") ?? false, progress: { [weak self] fraction in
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

/// What keeps the app running with the phone locked. iOS lets an app go on in the background
/// while it follows the position, and that is all this is for: where the phone is does not
/// matter here. The location plugin's watcher did the same job with the best accuracy there is,
/// which is the GPS receiver on all day (a warm phone, and its battery gone by the evening).
/// This asks for the coarsest position, which iOS answers from the phone masts and the Wi-Fi
/// around, the GPS off. The Navigator, while it leads somewhere, still asks for the real one.
final class KeepAlive: NSObject, CLLocationManagerDelegate {
    static let shared = KeepAlive()
    private var manager: CLLocationManager?

    func set(_ on: Bool) {
        DispatchQueue.main.async { // CLLocationManager belongs to the main thread
            if !on {
                self.manager?.stopUpdatingLocation()
                self.manager = nil
                return
            }
            if self.manager != nil { return }
            let m = CLLocationManager()
            m.delegate = self
            m.desiredAccuracy = kCLLocationAccuracyThreeKilometers
            m.distanceFilter = 3000
            m.activityType = .other
            m.pausesLocationUpdatesAutomatically = false
            m.allowsBackgroundLocationUpdates = true
            // With "Always" allowed there is no blue mark at the top of the screen; with "While
            // using the app" iOS shows it whatever is asked here.
            m.showsBackgroundLocationIndicator = false
            if m.authorizationStatus == .notDetermined { m.requestWhenInUseAuthorization() }
            m.startUpdatingLocation()
            self.manager = m
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {}
    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        // Allowed after the question: start again, the first start was refused.
        if manager.authorizationStatus == .authorizedAlways || manager.authorizationStatus == .authorizedWhenInUse {
            manager.startUpdatingLocation()
        }
    }
}

/// WebSockets to things on the home network (lanOpen): one session, whose only liberty is to take
/// the certificate such a thing signs for itself, and only from an address of the home network.
final class LanSockets: NSObject, URLSessionDelegate {
    static let shared = LanSockets()
    private var session: URLSession!
    private var tasks: [Int: URLSessionWebSocketTask] = [:]
    private var next = 1
    private let lock = NSLock()
    var emit: (([String: Any]) -> Void)?

    override init() {
        super.init()
        session = URLSession(configuration: .default, delegate: self, delegateQueue: nil)
    }

    static func local(_ host: String) -> Bool {
        if host.hasSuffix(".local") || host.hasPrefix("192.168.") || host.hasPrefix("10.") { return true }
        let p = host.split(separator: ".")
        if p.count == 4, p[0] == "172", let b = Int(p[1]), (16...31).contains(b) { return true }
        return false
    }

    func open(_ url: URL) -> Int {
        lock.lock()
        let id = next
        next += 1
        let t = session.webSocketTask(with: url)
        tasks[id] = t
        lock.unlock()
        t.resume()
        listen(id, t)
        return id
    }

    private func listen(_ id: Int, _ t: URLSessionWebSocketTask) {
        t.receive { [weak self] r in
            guard let self else { return }
            switch r {
            case .success(let m):
                if case .string(let text) = m { self.emit?(["id": id, "text": text]) }
                self.listen(id, t)
            case .failure(let e):
                self.lock.lock()
                self.tasks[id] = nil
                self.lock.unlock()
                self.emit?(["id": id, "closed": true, "error": e.localizedDescription])
            }
        }
    }

    func send(_ id: Int, _ text: String, done: @escaping (Error?) -> Void) {
        lock.lock()
        let t = tasks[id]
        lock.unlock()
        guard let t else {
            done(NSError(domain: "glyph.lan", code: 1, userInfo: [NSLocalizedDescriptionKey: "closed"]))
            return
        }
        t.send(.string(text), completionHandler: done)
    }

    func close(_ id: Int) {
        lock.lock()
        let t = tasks.removeValue(forKey: id)
        lock.unlock()
        t?.cancel(with: .normalClosure, reason: nil)
    }

    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        if challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
           let trust = challenge.protectionSpace.serverTrust, LanSockets.local(challenge.protectionSpace.host) {
            completionHandler(.useCredential, URLCredential(trust: trust))
        } else {
            completionHandler(.performDefaultHandling, nil)
        }
    }
}
