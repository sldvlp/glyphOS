# Releasing glyphOS

One version number for everything: the glasses' firmware, the phone app, the runtime. A release
is that number on all three.

## 1. A new version

```sh
scripts/version.sh 1.1.5     # every place the number lives, and the app's own lens
scripts/build.sh             # the firmware; writes release/ (the package, version.txt)
```

Write the version's section in `CHANGELOG.md` (it becomes the release's notes), then:

```sh
make test test-link check-home check-paging check-i18n
scripts/update.sh            # the glasses and the iPhone on the cable
```

Wear it. A release is published after it has run on real glasses, not before.

## 2. The GitHub release, and the installer

Commit and push to `main`. When `release/version.txt` changed in that push, the workflow in
`.github/workflows/release.yml` makes the release `vX.Y.Z` by itself, with the firmware package,
the bridge, `ota.py` and `install.py` attached. Nothing to do by hand; look under **Actions** if
no release appears (Actions must be enabled for the repository).

The installer (`installer/install.sh`, `install.bat`, `install.py`) always takes the latest
release, so it needs no change from one version to the next. It needs the repository to be public
(or `GITHUB_TOKEN` set). To try it without changing anything:

```sh
python3 installer/install.py --list      # only looks: the arms in range and what they run
```

The site is `docs/`, served by GitHub Pages (Settings → Pages → branch `main`, folder `/docs`).
Its films are made again with `python3 tools/demo.py` when the screens change.

## 3. The iPhone app: TestFlight, then the App Store

The App Store's build differs from the one `scripts/companion.sh` installs from the cable in one
thing: it does not use the location service to stay awake (Apple allows that service in the
background for location's own sake only). It stays alive on the Bluetooth link, as an accessory's
app is meant to. **Try this build with the phone locked before every upload** (section 4).

```sh
scripts/companion.sh store   # builds it, sets the version and a new build number, opens Xcode
```

In Xcode: device **Any iOS Device (arm64)** → **Product → Archive** → **Distribute App →
App Store Connect → Upload**.

In App Store Connect, the first time:

1. **My Apps → +** → New App: iOS, name `glyphOS`, bundle ID `com.gabrielevierti.glyphos`.
2. **App Privacy**: the privacy policy is `https://gabrielevierti.github.io/glyphOS/privacy.html`.
   The questionnaire is yours to answer; the facts are in that page (no server of the author's, no
   analytics, no advertising, no account; requests go from the phone straight to the public
   services it lists).
3. **TestFlight → External Testing**: a group, the build, the test information below, then
   **Create Public Link**. The first build of a version waits for TestFlight's review.
4. Later, for the App Store itself: screenshots (`docs/media/phone-*.png` are the right pages; take
   them again on a real iPhone at the sizes App Store Connect asks for), the texts below, the
   review notes below, a video of the app with real glasses.

For each new version: `scripts/companion.sh store`, archive, upload, add the build to the group.
A TestFlight build stops working after 90 days: upload again before then.

### Texts

**Name**: glyphOS

**Subtitle**: Open OS for smart glasses

**Description**

> glyphOS is an open-source operating system for Even Realities G1 smart glasses. This app is its
> other half: it runs the apps and the assistant, and the glasses show them.
>
> It needs G1 glasses on which you have installed the glyphOS firmware yourself, from
> github.com/gabrielevierti/glyphOS. It does not work with glasses running Even's own firmware.
> Without glasses, the apps run on a lens on the phone's screen.
>
> • Apps: Navigator, Weather, News, Stocks, Notes, Notifications, Translator, live Captions,
> Teleprompter.
> • Juno, the assistant: hold a touch bar and talk. It opens and drives the apps, and answers with
> lists, tables and charts on the lenses.
> • Local only: speech recognition and the language model run on your phone, or on a computer of
> your own at home. No account, no cloud AI.
> • Your Dashboard, laid out by dragging.
> • English, Italian, Spanish, French, German, Portuguese.
>
> glyphOS is not affiliated with, endorsed by or supported by Even Realities.

**Keywords**: smart glasses, G1, HUD, assistant, captions, translator, teleprompter, navigator,
open source

**Support URL**: https://github.com/gabrielevierti/glyphOS/issues ·
**Marketing URL**: https://gabrielevierti.github.io/glyphOS/

### Notes for the review (and TestFlight's test information)

> glyphOS is the companion app of an open-source operating system for Even Realities G1 smart
> glasses (https://github.com/gabrielevierti/glyphOS). It is not affiliated with Even Realities.
>
> No account and no login. No hardware is needed to try it: with no glasses connected, the same
> apps run on a lens shown at the top of the home screen ("No glasses: the apps run here, on the
> phone"). Tap an app's tile, then use the L and R buttons under the lens: they are the glasses'
> two touch bars (tap, double tap, hold).
>
> Juno, the assistant, runs on the device. On first start the app downloads a speech model
> (Whisper) and a language model over Wi-Fi, a few gigabytes; wait for it to finish, then open the
> Juno tile and type a question, or tap Speak.
>
> Permissions:
> - Bluetooth: the link to the glasses (background mode bluetooth-central: the glasses keep
>   working with the phone locked).
> - Location: the Navigator (turn-by-turn directions shown on the glasses) and the weather where
>   you are. In the background only while the Navigator is guiding.
> - Microphone: the Speak button on Juno's page, when no glasses are connected.
> - Calendar and Reminders: Juno adds an event or a reminder when asked.
> - Local network: optional, to reach the user's own television, router, or a model on the user's
>   own computer at home.
>
> A video of the app with the glasses: <link>

## 4. What to try before a release

On the glasses (after `scripts/update.sh`):

- the splash, the Dashboard on both lenses, looking up and down, both touch bars;
- Juno by voice: a question, opening an app, a timer;
- Captions and the Translator for a few minutes;
- a notification with the screen off, a call (and refusing it with the left bar);
- what you set up under Settings → Home;
- after a few hours, the arms' log: the battery lines, and `resting` in them.

The App Store's build (`scripts/companion.sh store`, run from Xcode on your own iPhone), with the
phone **locked** in a pocket:

- ten minutes, then look up: is the Dashboard there, and current?
- Juno by voice: does the answer still come?
- a timer of two minutes: does it ring on the lenses?
- the Navigator on a short walk; the Translator for five minutes.

Anything that works from the cable's build and not from this one is the Bluetooth-only background
at work: note what, and fix it before uploading.

From a clean copy of the repository, on a computer that never had it:

```sh
git clone https://github.com/gabrielevierti/glyphOS && cd glyphOS
make test test-link check-home check-paging check-i18n
make sim                                   # and, in another terminal:
(cd runtime && npm install && npm start)
```
