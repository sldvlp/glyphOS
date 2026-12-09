# glyphOS companion

The glasses' apps, Dashboard and settings on the phone: one app for iPhone,
Android and Apple-silicon Macs (the iPhone app runs there as an iPad app).

    scripts/companion.sh            # iPhone and Mac: builds, opens Xcode
    scripts/companion.sh android    # Android: builds, opens Android Studio

In Xcode, once: Signing & Capabilities, your team. Then run it on your iPhone,
or on "My Mac (Designed for iPad)".

## What it does

- **Occhiali**: both arms, their version, battery and panel; screen on/off,
  brightness (or automatic), the head-up calibration.
- **App**: the apps that run on a phone: Assistant, Navigator, Translate,
  Transcribe, Notes, Timer, Weather, Hello (the same code as `apps/`). Mac and
  Music need a computer: `scripts/apps.sh`.
- **Note**: what the Notes app shows (the assistant adds to it too).
- **Dashboard**: stocks, the news feed, calendars (.ics links), the weather's
  place; a notification by hand.
- **Naviga**: where to, by car, bike or on foot: the way shows on the glasses.
- **AI**: who answers (ChatGPT, Claude, DeepSeek, a server at home such as
  Ollama or LM Studio with Qwen, or the iPhone's own Apple Intelligence) and
  who listens (OpenAI, a Whisper server at home, or the phone's recognizer);
  the translator's languages. The keys stay on the phone.
- **Altro**: keep running with the phone locked; Android's notifications on the
  Dashboard; the log.

## On the glasses

Assistant, Translate, Transcribe: **hold** the bar to talk, **let go** to
send; a **double tap** opens the carousel there. Translate and Transcribe
also listen on their own: **tap** to start and stop.

## How it is made

`src/`: the Bluetooth link (`ble.ts`: both arms, the glyphOS link cut into
writes, at most 6 messages on their way to an arm; SMP for updates), updates
(`smp.ts`, `ota.ts`), the phone's storage, calendar, GPS and native part
(`mobile.ts`, `native.ts`) and the pages (`main.ts`). Everything else is the
runtime's core (`../runtime/src`: glasses, ui, session, dashboard, ai, nav,
audio) and the apps in `../apps`, bundled by esbuild into `www/`.

`native/glyph-native` is the app's own plugin: on iPhone, Apple's on-device
model (iOS 26, Apple Intelligence) and speech recognizer; on Android, Gemini
Nano (ML Kit's Prompt API), the speech recognizer (Android 13+) and the
notification listener.

iPhone notifications come from the glasses: the right arm, paired with the
iPhone (More: "Attiva"), reads them (ANCS) and the app puts them on the
Dashboard.

## Not yet

- Notifications on the glasses without the phone app running (they go
  through it, so that both lenses get them).
