# glyphOS companion

The glasses' apps, Dashboard and settings on the phone: one app for iPhone,
Android and Apple-silicon Macs (the iPhone app runs there as an iPad app).

    scripts/companion.sh            # iPhone and Mac: builds, opens Xcode
    scripts/companion.sh android    # Android: builds, opens Android Studio

In Xcode, once: Signing & Capabilities, your team. Then run it on your iPhone,
or on "My Mac (Designed for iPad)".

## What it does

- **Glasses**: both arms, their version, battery and panel; screen on and off,
  brightness (or automatic), the head-up calibration; what the lenses show,
  live; both touch bars as buttons.
- **Apps**: the ones that run on a phone, each with its own page of settings:
  Juno, Navigator, News, Stocks, Notes, Notifications, Weather, Translate,
  Captions, Teleprompter (the same code as `apps/`). Music and Mac need a
  computer: `scripts/apps.sh`. With no glasses connected the apps run on the
  phone's own lens, and Juno listens with the phone's microphone.
- **Customize the Home**: the Dashboard's layout, drag and drop, and your own
  widgets.
- **Settings**: the language of everything; brightness; the head-up angle;
  Juno's resources (the language model and Whisper: on the phone, or on a
  computer of yours at home through Ollama and a Whisper server; never an
  online service, no keys); keeping the apps running with the phone locked;
  the glasses' logs.

## On the glasses

Juno: **hold** a bar to talk, **let go** to send. Translate and Captions
listen from the moment they open, and stop when you leave them; a double tap
clears the page.

## How it is made

`src/`: the Bluetooth link (`ble.ts`: both arms, the glyphOS link cut into
writes, at most 6 messages on their way to an arm; SMP for updates), updates
(`smp.ts`, `ota.ts`), the phone's storage, calendar, GPS and native part
(`mobile.ts`, `native.ts`) and the pages (`main.ts`). Everything else is the
runtime's core (`../runtime/src`: glasses, ui, session, dashboard, ai, nav,
audio) and the apps in `../apps`, bundled by esbuild into `www/`.

`native/glyph-native` is the app's own plugin: on iPhone, Apple's on-device
model (iOS 26, Apple Intelligence) and speech recognizer; on Android, Gemini
Nano (ML Kit's Prompt API), GigaAM v4 on the phone (Sber's model, Russian and
English, 242 MB, downloaded once and run offline by sherpa-onnx; the phone's
own recognizer, Android 13+, for the rest), and the notification listener.

iPhone notifications come from the glasses: the right arm, paired with the
iPhone (More: "Attiva"), reads them (ANCS) and the app puts them on the
Dashboard.

## Not yet

- Notifications on the glasses without the phone app running (they go
  through it, so that both lenses get them).
