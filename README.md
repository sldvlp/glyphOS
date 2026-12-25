# glyphOS

> [!IMPORTANT]
> **This is a personal fork** of [gabrielevierti/glyphOS](https://github.com/gabrielevierti/glyphOS), kept in sync with upstream (`git fetch upstream && git merge upstream/main`). Everything here is upstream's work, plus the few things listed in [In this fork](#in-this-fork).

**An open operating system for Even Realities G1 smart glasses: its own firmware on the glasses, its own apps and its own assistant on your phone, and nothing in the cloud.**

<p align="center"><img src="docs/logo.svg" width="96" alt="glyphOS: an open ring with four bars of sound in it"></p>

<p align="center"><img src="docs/media/tour.gif" width="100%" alt="glyphOS in the simulator: the boot splash, the Dashboard, Status and the quick settings, the Weather app and its days, the list of apps, the screen going dark"></p>
<p align="center"><sub>glyphOS, filmed in its real-time simulator (<code>python3 tools/demo.py</code>). <b><a href="https://gabrielevierti.github.io/glyphOS/">The site</a> shows every app and Juno at work.</b></sub></p>

> [!CAUTION]
> **Do it at your own risk. I am not liable for any damage to, or bricking of, your device.**
> glyphOS replaces Even's firmware. An update that goes wrong can leave an arm unable to start or to take another update, it very likely voids your warranty, and the Even app stops working with the glasses. glyphOS is not an Even Realities product and comes with no warranty of any kind. Read the [disclaimer](DISCLAIMER.md) and [Real glasses](#real-glasses) before you install anything.

- **On the glasses**: a firmware written from scratch. The Dashboard, Status, the list of apps, Juno's panel, notifications and calls, both lenses in step, updates over Bluetooth. Motion is played by the glasses themselves, at up to 60 frames a second.
- **On the phone** (iPhone, Android): the apps and Juno. Navigator, Weather, News, Stocks, Notes, Notifications, the Translator, live Captions, the Teleprompter. Every app also runs on the phone alone, with no glasses.
- **Juno**, the assistant: hold a touch bar and talk. It opens and drives the apps, answers with lists, tables and charts on the lenses, remembers what you tell it.
- **Local only**: speech recognition (Whisper) and the language model run on the phone, or on a computer of yours at home. No accounts, no keys, no cloud AI.
- **Six languages**, everywhere: English, Italian, Spanish, French, German, Portuguese.

glyphOS is a complete firmware for the G1 on Zephyr (nRF Connect SDK): the application core written from scratch, the network core (Bluetooth controller and the radio link between the two arms) taken from [JohnRThomas](https://github.com/JohnRThomas)'s open-source firmware for the G1 ([Even-G1-Firmware](https://github.com/JohnRThomas/Even-G1-Firmware)) so that it stays compatible with what is on the glasses. Its heart is the same idea as [Glyph CFW](https://github.com/gabrielevierti/glyph/blob/main/docs/CFW.md): a screen is a **display list**, a list of drawing calls whose coordinates can be small programs of time. The glasses keep the list and redraw it themselves, frame by frame, for as long as anything in it moves. A slide, a scroll, a bar filling up: sent once, played on the lens, at up to 60 frames a second.

> **Status: one person's project, worn every day.** I wear it on my own G1 and try each release there before publishing it. It also runs in the [Renode G1 simulator](https://github.com/JohnRThomas/Even-G1-Simulator), which emulates the G1's chips, and in its own real-time simulator (`make sim`), where the films here were made. What has and has not been checked on real glasses is in [What is verified, and how](#what-is-verified-and-how).

## In this fork

Three changes on top of upstream, each also written in the [changelog](CHANGELOG.md):

- **QRing R08 ring support** (the phone app): the phone connects to a QRing R08 smart ring over Bluetooth LE and turns its touch pad into the glasses' **left bar** — one tap on the ring is a tap on the left bar, two taps a double tap, three taps a long press, four taps turn the lenses' screen off; touching the ring when it sleeps wakes the screen back up. The card in Settings → R08 connects and reconnects by itself and shows the ring's battery. Touches arrive as ring notifications, not as phone buttons, so they reach the glasses with the phone locked and while music is playing.
- **Cyrillic on the lenses**: the reading fonts carry the full Cyrillic block (Russian with ё, Ukrainian, Belarusian, Serbian), so notifications, Dashboard lines and Juno's answers in Cyrillic are drawn as they come.
- **No home integrations**: the LG television and fridge, the Iliadbox/Freebox router and the iPhone Shortcuts tool are removed; Settings → Home is gone.

## Install

On a pair of G1, from a Mac, a Windows PC or a Linux computer with Bluetooth and Python 3.10 or newer:

```sh
# macOS, Linux
curl -fsSL https://raw.githubusercontent.com/gabrielevierti/glyphOS/main/installer/install.sh | bash
# Windows: download installer/install.py and installer/install.bat, then double-click install.bat
```

The installer makes its own Python environment in `~/.glyphos`, downloads the [latest release](https://github.com/gabrielevierti/glyphOS/releases/latest) and sends it to both arms over Bluetooth, one after the other. Run it again any time to update; `--list` only looks, `--version 1.0.6` takes another release, `--file some.zip` any update package (Even's own, to go back).

- Glasses that still run **Even's firmware**: in their charging case with the lid open. It asks before replacing it.
- Glasses that already run **glyphOS**: out of the case, unfolded.
- The phone's Bluetooth off meanwhile (or the Even / glyphOS app closed).

Read [Real glasses](#real-glasses) first: a firmware that does not bring Bluetooth up can only be recovered by opening the arm. Every release here has run on my own pair before it is published.

Then the phone app, which is where the apps and Juno run: `scripts/companion.sh` (iPhone, Android, Apple-silicon Mac), [companion/README.md](companion/README.md).

**Releases.** Every build writes its package to `release/`; pushed to `main`, GitHub makes the release by itself (`.github/workflows/release.yml`) and the installer takes it.

## What it does

| | |
|---|---|
| **Boot splash** | The name and the version, unfolding, lit by a passing light. |
| **The pages** | Two, sliding left and right: the **Dashboard** (the time, big, and the widgets you place on it from the phone or ask Juno for: weather, next event, notifications, stocks, a chart, news, your own; a strip along the bottom) and **Status** (versions, frame time, memory, the link, the battery, and the quick settings: brightness, head-up, turn off). The apps open by Juno, or from the phone. |
| **Apps** | They run on the phone and draw on the lenses, each a page in the list of apps: Navigator, Weather, News, Stocks, Notes (a note with a list in it is ticked off item by item), Notifications, the **Translator** (any language spoken around you, as live subtitles in yours), **Captions** (what is said around you, written as it is said) and the **Teleprompter** (your speech, scrolling as it hears you read it). One page turn in all of them. [Write your own](#write-an-app). |
| **Juno** | glyphOS's own assistant, **over everything**: hold the right bar anywhere (the Dashboard, a page, an app) and speak; let go and it answers in a panel along the bottom of the lenses, then goes. It runs glyphOS: opens apps, the weather, timers, notes and mails, the way somewhere, the stocks it follows, the news feeds, the Dashboard's widgets, the weather's city, a company's numbers and who it is; a model for the rest, with the web. See [Juno](#juno). |
| **The touch bars** | See [Using it](#using-it). Taps move between the two pages and are the apps' own; the long press is never an app's: right bar Juno; left bar Juno on the Dashboard, back in an app. |
| **Both lenses, as one** | The right arm leads: every change (a page, an app's frame, the brightness) is started a moment ahead, the left arm told over the arms' radio link, and both show it at the same instant; neither shows a new picture before the other can. Juno's panel is drawn by both arms from the same message. |
| **The apps that come with it** | **Navigator** (turn by turn, a head-up map that zooms with the speed, saved places: "portami a casa"), **Weather**, **News** (your feeds, translated, the article to read), **Stocks** (the list, five days drawn, the company: day and year range, volume, sector, who it is), **Notes**, **Notifications** (the iPhone's, through ANCS; read on the lenses as they arrive, a call shown with who is calling and refused by holding the left bar), **Translate**, **Captions**, **Teleprompter**; on a computer also **Music** and **Mac**. |
| **The phone app** | glyphOS's companion (iPhone, Android): pairs with both arms, runs the apps and Juno, lays out the Dashboard (drag and drop, your own widgets), each app's settings on its own page, Juno's page to write to it, the language for everything. |
| **In your language** | English, Italian, Spanish, French, German, Portuguese: the glasses' own screens, the apps, Juno, the app on the phone. |
| **The time** | From the iPhone itself (Current Time Service), even before the app is opened. |
| **Updates over Bluetooth** | `scripts/ota.sh flash`: the newest build to both arms at once; both lenses show "GLYPHOS v…", one bar, and each arm's percentage; both restart together. |
| **glyphOS link (v2)** | Between the glasses and the host: the tabs, the time, the language, the gestures, the Dashboard's data, Juno's panel, and Glyph CFW's draw protocol for the app on show ([`shell/link_v2.h`](shell/link_v2.h)). |
| **Display server** | Plays the list on screen up to 60 times a second while something moves and sleeps when nothing does. Only the panel rows a frame changed are sent. |

## Using it

Each touch bar has four gestures: **tap**, **double tap**, **long press** (half a second) and **long hold** (2 s on).

Two pages, the **Dashboard** and **Status**; the apps open by **Juno** ("apri il meteo", "trascrivi", "portami a casa") or from the phone.

| | On the pages (Dashboard, Status) | In an app |
|---|---|---|
| **Tap / double tap, left bar** | the other page | the app's (the next item, the next page) |
| **Long press, left bar** | Dashboard: **Juno** · Status: the quick setting chosen | back to the Dashboard |
| **Tap / double tap, right bar** | Dashboard: the other page · Status: the next quick setting / open it | the app's |
| **Long press, right bar** | **Juno**, listening while held | **Juno**, over the app |

Juno also has its own app among the others (a tap: talk; the conversation stays on show). With Juno's panel on show, a tap is Juno's: the next page of a long answer (or away), a double tap sends it away; it also goes by itself once read. A long press let go at once leaves Juno listening hands-free, until a pause or a tap.

Look up: the screen comes on (from the angle you set in Status → Head-up); look down: it goes off. The pages slide like the Dashboard's in every app too: a new page comes in from one side as the old one goes out the other.

## Juno

Juno is not an app among the others: it is part of glyphOS, on the glasses over whatever is on show, on the phone as its own page (write to it, read the conversation, open a drafted mail). It is deterministic where it can be: what glyphOS knows how to do is done by the words, at once, in the language of the settings, and never invented; a model (the phone's own, or one on a computer of yours at home through Ollama: never an online service) answers the rest, with the web, and can use the same skills as tools. It cannot be talked into another language or another role. In Italian it is formal (it addresses you as *Lei*). It never acts on its own: what changes something (a stock, a feed, the Dashboard) is done only when you say it, and what leaves the glasses (a mail) is asked again before. Questions are answered from the web first (a search, the first pages read; a place found on the phone's maps), so the answer comes from facts, not from what a small model guesses. A small model that writes a tool call as text instead of making it gets it made for it, and is asked again with the result.

| Say (any of the six languages) | Juno does |
|---|---|
| "apri il meteo", "vai alla home", "apri i sottotitoli", "traduci" | opens the app, the Dashboard |
| "aprimi il meteo di Roma per sabato" | the Weather app on that city and that day |
| "che tempo fa domani a Roma", "imposta il meteo su Torino" | the forecast; the weather's city for the Dashboard |
| "metti un timer di 10 minuti", "quanto manca?", "ferma il timer" | Juno keeps the time (the Timer app shows it too): it counts at the top of every screen, and when it rings Juno says so on the lenses |
| "prendi nota che…", "leggimi la nota sulla spesa" | writes and reads your notes |
| "scrivi una mail a Marco che arrivo tardi" | drafts it (with a model, if there is one); Mail opens on the phone to check and send |
| "portami a casa", "naviga verso il Duomo a piedi" | the Navigator, from your saved places or a search |
| "aggiungi Apple alla borsa", "togli Eni dai titoli" | the Stocks app's watchlist |
| "quanto vale Nvidia", "parlami dell'azienda Ferrari" | price, change, day and year range, and who the company is |
| "aggiungi il Post alle notizie", "togli BBC dalle notizie", "notizie su Formula 1" | the News app's feeds (a paper, an address, or a topic); headlines on anything |
| "metti il grafico di Nvidia nella home", "togli il calendario dalla home", "in basso metti la borsa e le notizie" | the Dashboard's widgets and its bottom strip |
| "funziona tutto?", "ci sono problemi?" | checks the glasses and the app: each arm connected, its version against the app's (one version for both), batteries, touch bars, displays, what listens and what answers; says what is wrong and how to fix it |
| "test", "mi sente?" | says it works, and asks what to test |
| "cerca su internet …", anything else | the web, a model |

**Answers drawn, not only said.** A list is an ordered list, never a row of commas; data comes as a table, bars, a line, rings with their values ([`runtime/src/visual.ts`](runtime/src/visual.ts)): on the glasses in the Juno app, on the phone in the chat.

**Listening.** glyphOS hears with its own speech recognition: OpenAI's Whisper (large-v3-turbo, compressed by Argmax to 632 MB) running on the iPhone itself through WhisperKit, on the Neural Engine. Downloaded once (Settings → Intelligence → Who listens), then offline, in every language, the language found by itself; Juno listens in the language chosen in Settings and, with no words in it, in any. Apple's recognizer is not used at all: until Whisper is downloaded, Juno, Transcribe and Translate say so and do not listen.

**Memory.** Every question and answer, with what it drew, the time and tags, kept (not forgotten: the more you use Juno, the more it knows), and what you ask it to remember ("ricordati che…"); searchable on the phone (words, tags) and by Juno ("cosa le avevo chiesto su Nvidia?", "cosa sai di me?"), and read by Juno before it answers.

**Context.** Juno knows where it runs and what it runs: it is your agent in the glyphOS app, on your phone, running your G1; before a model answers it is told the versions of everything, each arm of the glasses as it is now (connected, version, battery, touch bar), the phone, what listens and what answers, the apps, the date and place, what you asked it to remember and what you asked before on the subject. A question about glyphOS itself (the microphone, the glasses, an update) is answered from that, never with advice found on the web for something else.

**Extended by the apps.** Each app says what it adds to Juno (`juno` in [`runtime/src/api.ts`](runtime/src/api.ts): what it does, how to ask, its own commands); "cosa sai fare?" lists them all, and an app's own commands are asked before Juno's. A new app with `juno` extends Juno the moment it is loaded:

```ts
export default {
  name: "Plants",
  start(ui) { /* … */ },
  juno: {
    does: { en: ["Tells when to water your plants"], it: ["Dice quando annaffiare le piante"] },
    say: { en: ["when do I water the basil?"], it: ["quando annaffio il basilico?"] },
    async handle(question, lang) {
      if (!/annaff|water/i.test(question)) return null;
      return { answer: "Basil: tomorrow.", visual: { kind: "list", items: ["Basil: tomorrow", "Fern: Friday"] } };
    },
  },
} satisfies App;
```

The code: [`runtime/src/juno.ts`](runtime/src/juno.ts) (listening, the panel, the conversation), [`runtime/src/jarvis.ts`](runtime/src/jarvis.ts) (glyphOS's own commands, the guard on language and role), [`runtime/src/skills.ts`](runtime/src/skills.ts) (stocks, feeds, the Dashboard, companies, mail, the web), the panel itself in [`shell/system.c`](shell/system.c) (`juno_overlay`).

### What Juno can do

| | Say |
|---|---|
| Opens the apps and works inside them | “open the weather”, “show me Microsoft's chart” |
| Takes you there, on the lenses | “take me to via Savona”, “directions to the station by bike” |
| The weather | “will it rain tomorrow in Como?” |
| The news | “today's news”, “news about Formula 1” |
| Stocks | “add Nvidia to my stocks”, “how is Apple doing?” |
| Notes and lists | “write down…”, “read me my note about…”, “a shopping list: milk, bread” |
| Timers, reminders, the calendar | “a timer for 10 minutes”, “remind me to call Marco at six” |
| The Home on the glasses | “put the weather where the calendar is” |
| Translates, captions and writes down what people say | “translate”, “open the captions”, “transcribe” |
| Looks things up on the web | “who won last night?” |
| Remembers what you tell it | “remember that my shoe size is 43” |
| Drafts mails, for you to check and send | “write a mail to Marco: I'll be late” |

### Cosa sa fare Juno

| | Dì |
|---|---|
| Apre le app e ci lavora dentro | “apri il meteo”, “fammi vedere il grafico di Microsoft” |
| Ti porta a destinazione, sulle lenti | “portami in via Savona”, “indicazioni per la stazione in bici” |
| Il meteo | “domani piove a Como?” |
| Le notizie | “le notizie di oggi”, “notizie sulla Formula 1” |
| La borsa | “aggiungi Nvidia alla borsa”, “come va Apple?” |
| Note e liste | “scrivi che…”, “leggimi la nota su…”, “una lista della spesa: latte, pane” |
| Timer, promemoria, calendario | “un timer di 10 minuti”, “ricordami di chiamare Marco alle sei” |
| La Home sugli occhiali | “metti il meteo al posto del calendario” |
| Traduce, sottotitola e trascrive quello che dicono | “traduci”, “apri i sottotitoli”, “trascrivi” |
| Cerca sul web | “chi ha vinto ieri sera?” |
| Ricorda quello che gli dici | “ricorda che porto il 43 di scarpe” |
| Prepara le mail, da controllare e inviare | “scrivi una mail a Marco: arrivo tardi” |

### Languages

Italiano · English · Español · Français · Deutsch · Português. One setting (the phone app, Settings → Language): Juno listens and answers in it, and every word of the app and of the glasses is in it — nothing is left in another language. The translator hears and translates more (Dutch, Japanese, Chinese, Korean, Russian, Arabic).

## How it works

```
 phone / computer ──BLE──▶ link service ─────────┐
 touch bar (AW93203) ──▶ tap ──┐                 ▼
 IMU (LSM6DSO) ──▶ head up/down ──▶ display server: shell builds lists,
                                     core plays them, 60 fps max
                                              │
                                              ▼
                                   JBD013 micro-LED over SPI
```

| | |
|---|---|
| [`firmware/`](firmware) | The firmware: board setup and power (nPM1300), the display, touch bar and IMU drivers, Bluetooth, the display server, the link to the network core and to the other arm. Devicetree, flash layout and build files for the G1. |
| [`firmware/net_core/`](firmware/net_core) | The network core image: [JohnRThomas](https://github.com/JohnRThomas)'s code, taken from his [Even-G1-Firmware](https://github.com/JohnRThomas/Even-G1-Firmware) ([its note](firmware/net_core/README.md)). |
| [`core/`](core) | The engine, plain C with no dependencies. `gx_expr` is the expression machine (typed i32/f32 stack, `time()`, easing curves, `lerp`); `gx_list` draws display lists (rounded rectangles, lines, images, copies, moving clips, nested lists, stereo depth) in the panel's 4-bit format; `gx_build` builds lists in C (`gx_anim()` is Glyph's `Tween`). |
| [`shell/`](shell) | The system (`system.c`: the row of tabs, what each input does; the firmware and glyphsim run the same code), the splash, the pages, gestures, text in display lists, and glyphOS's fonts (Inter, generated by `tools/mkfont.py`). |
| [`runtime/`](runtime) | The host: runs the apps on a computer (Node 22.6+, TypeScript) and draws them with Glyph CFW. Reloads an app when you save it. |
| [`apps/`](apps) | The apps: one folder each, `app.ts` (Navigator, Weather, News, Stocks, Notes, Notifications, Translate, Captions, Teleprompter; `timer/` is no longer loaded: Juno keeps the time; Music and Mac on a computer). See [`apps/README.md`](apps/README.md). |
| [`docs/hardware.md`](docs/hardware.md) | The G1's hardware: chips, buses, pins, register sequences, flash layout. |
| [`sim/`](sim) | [`renode-turbo.patch`](sim/renode-turbo.patch) for the simulator (see [Simulator speed](#simulator-speed)). |
| [`tools/`](tools) | `glyph_link.py` (link packets), `preview` and `shell_preview` (render on a computer, as the glasses would), `film.py` and `video.py` (GIFs and MP4s), `mkimage.py` and `mkfont.py` (art and fonts to 4-bit images). |
| [`tests/`](tests) | The core against Glyph CFW's own reference renderer, and the link end to end. |

### Same pixels as Glyph

`make test` generates thousands of random expressions and scenes with Glyph CFW's TypeScript code and replays them through the C core. Every value and every frame must match bit for bit: so far 65,600 programs and 43,200 frames, no difference. Anything Glyph builds for custom firmware draws the same on glyphOS, and Glyph's preview is glyphOS's preview.

## Run it

```sh
scripts/setup.sh    # once: the emulator into work/
scripts/run.sh      # everything, on one page: http://127.0.0.1:8341
```

One page, two simulators, one set of controls: at the top both lenses **in real time** (glyphsim, left lens on the left), under them the **emulator** running the real firmware with its consoles, state and controls; while it starts, the page shows its output. The head and touch-bar controls at the top drive both at once. The apps in `apps/` start too (the runtime, on this computer) and show up in both simulators: in glyphsim directly, in the emulator through its virtual phones and the firmware's Bluetooth link (slower, as everything there). Tap through to an app's page, then tap the right bar to open it. `EMULATOR=0 scripts/run.sh` for the real-time lenses alone, `APPS=0` without the apps. Ctrl-C stops everything.

### Write an app

```ts
// apps/weather/app.ts
import type { App } from "../../runtime/src/api.ts";

export default {
  name: "Weather",
  start(ui) {
    ui.show(ui.screen().header("Weather").text("18", 320, 48, { font: "clock", center: true }));
  },
  input(gesture, ui) { /* either bar: "tap" | "double" (the long press is Juno's, or back) */ },
} satisfies App;
```

Save it and it has its page after Status; save again and it reloads. `ui.screen(1)` turns to a new page with the system's slide. [`apps/README.md`](apps/README.md) has the whole API.

### The Dashboard's data

The runtime gathers it, no accounts or keys: stocks (Yahoo Finance's public data) and news (an RSS feed) out of the box; your calendar from an iCalendar link and your place for the weather in `runtime/config.json` (copy [`runtime/config.example.json`](runtime/config.example.json); it stays out of git). Notifications come from apps (`ui.notify`) and from anything on your Mac:

```sh
curl -d '{"app":"Build","text":"glyphOS 0.6.0 is ready"}' 127.0.0.1:8343/notify
```

The two, and what each is for:

| | |
|---|---|
| **glyphsim** (`make sim`) | glyphOS's own simulator: both lenses **in real time** in a browser. It runs the same code that draws the screens (splash, shell, gestures, fonts), natively, up to 60 frames a second. To see how it looks and feels. |
| **The emulator** (`scripts/sim.sh`) | The Renode G1 emulator: the **real firmware**, instruction by instruction, on emulated chips. To check that the firmware works. Slower than real time. |

### glyphsim

```sh
make sim            # then open http://127.0.0.1:8341
```

Needs only a C compiler (on macOS: `xcode-select --install`). **U** head up/down, **Space** right touch bar, **L** left touch bar (hold for a long press), or the buttons under each lens. The clock shows your computer's time.

### The emulator

Tested on macOS (Apple silicon) and Linux x86_64. Needs git, Python 3 and **Renode 1.17.0** exactly ([releases](https://github.com/renode/renode/releases/tag/v1.17.0); 1.17.1 breaks the simulator's models). On macOS, after moving it to Applications: `xattr -dr com.apple.quarantine /Applications/Renode.app`.

```sh
scripts/setup.sh    # once: the simulator into work/, with the speed-up patch
scripts/sim.sh      # the newest build in out/, or: scripts/sim.sh some_dfu_application.zip
```

Open http://127.0.0.1:8340 (the first start compiles the simulator's models and takes a minute). Both lenses play the splash. Then:

- **head-up** under the master lens: the shell rises on both lenses;
- **touch bar** under either lens: click = tap, click twice = double tap, hold = long press;
- **head-down**: the shell goes away.

The master (right arm) decides for both: its IMU sees the head, and it tells the slave over the arms' radio link what to show. A tap on the slave's touch bar is sent to the master.

To keep what the lenses show, frame by frame:

```sh
scripts/record.sh out/glyphos-0.3.0_dfu_application.zip   # 23 s of emulated time -> work/record/*.frames
python3 tools/video.py work/record demo.mp4               # both lenses side by side (numpy, Pillow, ffmpeg)
```

## Build it

Needs the nRF Connect SDK **2.5.1** and its toolchain: on macOS through nRF Connect for VS Code (*Open an existing application* → `firmware/`, board `nrf5340dk_nrf5340_cpuapp`), on Linux with `scripts/ncs-linux.sh`. Then:

```sh
source <ncs>/zephyr/zephyr-env.sh
scripts/build.sh    # -> out/glyphos-<version>_dfu_application.zip
```

The package holds the application image and the network core's Bluetooth controller (Nordic's `hci_ipc`), both signed for the G1's bootloader.

### One version

glyphOS has one version, `MAJOR.MINOR.PATCH`, for the glasses' firmware and the phone app together: they are released together and say the same number (the app's splash, its settings, Juno's report; the glasses' Status page and boot splash). It lives in `shell/version.h`; `scripts/version.sh` sets it everywhere it is written (the app's `package.json`, the iOS project's version and build number, Android's):

```sh
scripts/version.sh          # 0.5.0
scripts/version.sh patch    # 0.5.1   (each part one digit: 0.5.9 -> 0.6.0; or minor, major, or a number)
```

### Tests and previews (no glasses, no simulator)

```sh
make test-link   # link: writes -> messages -> frames
make test-text   # text: UTF-8 read letter by letter, the fonts' letters (Latin-1, Cyrillic)
make check-fonts # the two font outputs agree, and hold the Cyrillic letters
make test        # core vs Glyph CFW (needs ../glyph and Node)
make splash      # docs/splash.gif
make shell       # docs/shell.gif
make fonts       # shell/fonts_inter.c from Inter ($INTER_DIR says where Inter is)
make sim         # glyphsim
```

## Simulator speed

The simulator runs the firmware instruction by instruction on four emulated cores. Two things make it slow: the time quantum (the cores are brought in step every 50 µs, 100 µs without a phone: `PHONE=0 scripts/sim.sh`) and the panel's frame recording, which is how the browser sees the lenses. [`sim/renode-turbo.patch`](sim/renode-turbo.patch), applied by `setup.sh`, records once per panel update instead of once per row and compresses faster; the panel shows the same thing. `scripts/bench.sh` times 8 s of emulation three ways.

## What is verified, and how

Said plainly, because this is firmware for something you wear on your face.

| | |
|---|---|
| Core = Glyph CFW, value for value, pixel for pixel | `make test` |
| Link: writes reassembled, applied, drawn | `make test-link` |
| Text: UTF-8 read letter by letter, Latin-1 and Cyrillic held and drawn whole | `make test-text`, `make check-cyrillic`, `make check-fonts` |
| The shell: pages, the list of apps, the long presses, both lenses the same | `make check-home`, `make check-paging` (glyphsim, both lenses compared) |
| Every text of the phone app translated into the five other languages | `make check-i18n` |
| Firmware builds from scratch | `scripts/build.sh` in an empty workspace |
| Every app and Juno's tools, drawn as the glasses draw them | glyphsim + the runtime in a made-up world (`python3 tools/demo.py`: the films on the site) |
| **On real G1 glasses** (mine, with an iPhone) | the boot, the pages and the apps, Juno by voice, both lenses in step, the head-up angle, updates over Bluetooth from a Mac |
| **Not yet tried on real glasses or a real phone** | what 1.1.4 adds (Captions, the link resting with the lens); the notification read on the lenses, a call shown and refused; the phone's own microphone; Apple's on-device translation. They work in the simulator or against stand-ins. |
| **Battery** | less is kept on than before (the panel's power off when dark, the idle loop slower, the serial port off, the link resting), but I have no measured figure to give yet. Each arm writes its charge and what was on to its log every five minutes. |

**Known problems.** On my pair the **right touch bar** does not register touches under glyphOS (it did under Even's firmware): its controller answers but never finishes starting. The left bar does everything meanwhile (held on the Dashboard it is Juno), and the phone app has both bars as buttons. If yours works, or does not, [tell me](https://github.com/gabrielevierti/glyphOS/issues).

## Real glasses

The G1's bootloader is MCUboot, overwrite-only, and checks an RSA-2048 signature made with **MCUboot's public development key** (`python3 tools/check_keyhash.py <official zip>` shows it), so it accepts the application image built here. Before anyone flashes:

- **The network core.** Its own bootloader (b0n) checks the network core image against a key Even put in the chip. The image built here is signed with another key, so it would most likely be refused, and an arm without its Bluetooth controller can only be recovered over SWD. Flash **only the application image** (`app_update.bin`) and keep Even's network core: glyphOS talks to it with the same protocol as Even's application, since the network core here is JohnRThomas's reconstruction of Even's.
- **No going back without Bluetooth.** If an image does not bring Bluetooth up, only SWD (opening the arm) recovers it. Have an [nRF5340 DK](https://www.nordicsemi.com/Products/Development-hardware/nRF5340-DK) or a Raspberry Pi with OpenOCD first.
- Losing power while the bootloader copies can brick an arm. Charge both, flash one, check it, then the other: `scripts/ota.sh flash --arm R`, then `--arm L`.

### The first time: from Even's firmware to glyphOS, one arm at a time

The careful way, as it was done the first time on real glasses (the [installer](#install) does steps 3 and 5 for you). Each step says what proves it worked.

1. **The emulator first.** `scripts/run.sh`: the emulator runs the very `app_update.bin` you will flash. It must show the splash, then Home, and its virtual phone must connect (the runtime prints `[emulator] right arm: connected ... notifications on`). If the emulator does not get there, the glasses will not either.
2. **Have the way back.** Keep Even's own update zip (`work/vendor/even_g1_1.5.6_official.zip`). It is older than what your glasses probably run, which does not matter to the bootloader: Even signs every image as version 0.0.0, and glyphOS's are signed 0.0.0 too, so no version check stands in the way either direction. Charge both arms well.
3. **One arm, the left.** The glasses in the charging case **with the lid open** (Even's firmware takes an update only then: both arms are listening, `--arm L` picks the left one and leaves the right alone), Even app closed:
   ```sh
   scripts/ota.sh list --arm L          # shows "Even G1_..._L_..." and its images
   scripts/ota.sh flash --arm L         # asks before replacing Even's firmware
   ```
   It uploads (a minute or two), marks the image, restarts the arm, and waits for it to come back as **glyphOS L**. That line is the proof that glyphOS runs and its Bluetooth works. Then take the glasses out and look through the left lens: the splash, then Home.
4. **Prove the way back works**, still on that one arm: `scripts/ota.sh flash <Even's zip> --arm L` puts Even's firmware back; check the Even app sees the arm. Then `scripts/ota.sh flash --arm L` again.
5. **The right arm**, the same way (`--arm R`). Until both run glyphOS they do not talk to each other (different link packets).

If an arm comes back as Even G1, its bootloader refused the image and nothing changed. If it does not come back at all, only SWD recovers it.

### Looking into the glasses

```sh
scripts/glasses.sh info      # each arm: panel, touch bar, IMU (tilt), screen, frames drawn
scripts/glasses.sh log R     # the right arm's log since it started
scripts/glasses.sh wake      # the screen on, without the head or the touch bar
scripts/glasses.sh bridge    # then, in another terminal: cd runtime && npm start
scripts/apps.sh              # or both at once: the apps on the glasses with one command
scripts/companion.sh         # the phone app (iPhone, Android, Apple-silicon Mac): companion/README.md
scripts/glasses.sh headup    # when the head counts as up (also on the glasses: Status, Head-up)
scripts/glasses.sh touch     # the touch bars' controllers, live
```

### Updating over the air

Once both run glyphOS, out of the case is fine:

```sh
scripts/ota.sh list                 # the arms in range, and the images they hold
scripts/ota.sh flash                # the newest out/*.zip: application core, both arms at once
scripts/ota.sh flash --one-by-one   # one arm after the other (as from Even's firmware)
scripts/ota.sh flash out/glyphos-0.6.1_dfu_application.zip --arm R
```

The first run sets up a Python venv in `work/` (smpclient, bleak). Each arm is checked first: if it already runs that build, nothing is sent. Both arms get the build at the same time, each marks it for install, and only then do both restart together; if either fails, neither restarts. Close the Even app before. The network core is never sent unless you ask with `--net-core`, and on real glasses you should not.

## Roadmap

glyphOS is at a good point: it is what my G1 runs, every day.

**Done**

1. ~~Boot splash, shell, display server, Status~~ ✓
2. ~~Own firmware: board, display, touch bars, IMU, microphone, Bluetooth, the iPhone's time and notifications~~ ✓
3. ~~Both lenses as one~~ ✓: the right arm leads over the arms' link and starts every change a moment ahead; pages, app frames, brightness and Juno's panel at the same instant.
4. ~~Updates over Bluetooth~~ ✓ (`scripts/ota.sh flash`: both arms at once, one screen on both lenses)
5. ~~Apps as pages: link v2, the runtime on a computer and on the phone~~ ✓
6. ~~The phone app (iPhone and Android): the host on the phone, the Dashboard's layout, each app's settings~~ ✓
7. ~~Voice: the microphone, speech in six languages, translation, transcription~~ ✓
8. ~~Juno: the assistant over everything, running glyphOS (apps, stocks, feeds, the Dashboard, mail, a health check), answers drawn (lists, tables, charts, rings), a 30-day memory, extended by every app~~ ✓
9. ~~The apps: Navigator with saved places, Weather, News, Stocks, Notes, Notifications, Translate, Captions, Teleprompter~~ ✓
10. ~~Six languages everywhere~~ ✓

**Next**

11. **Juno's visuals on the panel**: small charts and lists over any app, without opening the Juno app.
12. **Juno, more**: calendar and reminders by the words, replies to notifications, a memory of what you asked.
13. **Power**: the PMIC watchdog, charging status on the lenses, a longer day on a charge.
14. **App SDK**: a package for apps, permissions, settings kept in flash.
15. **3D**: stereo depth.

## Credits

- [JohnRThomas](https://github.com/JohnRThomas) and his open-source firmware for the G1, [Even-G1-Firmware](https://github.com/JohnRThomas/Even-G1-Firmware), which he put on GitHub so that others could build on it. I took code from his repository to make glyphOS: the network core is his as it is; the rest of the firmware is my own work, built around what I need from the glasses. glyphOS is also tried in his [G1 simulator](https://github.com/JohnRThomas/Even-G1-Simulator) and updated with his OTA tool.
- Special thanks to FreedomCoder on the Even Realities Discord server as well!
- [Glyph](https://github.com/gabrielevierti/glyph) and its CFW module: the display-list protocol, the motion model, the reference renderer.
- [g2flash](https://github.com/jimrandomh/g2flash) and [Faceclaw](https://github.com/jimrandomh/faceclaw): where that protocol comes from, on the G2.
- Awinic's AW9320x driver (GPL-2.0-or-later): the touch bar's configuration table.
- [Inter](https://rsms.me/inter/) (SIL Open Font License 1.1): the splash and the shell's text.
- [WhisperKit](https://github.com/argmaxinc/argmax-oss-swift) (Argmax, MIT) and OpenAI's [Whisper](https://github.com/openai/whisper) (MIT): the speech recognition on the phone.

## Licence

GPL-3.0-or-later, like Glyph CFW and g2flash, whose protocol it speaks. See [LICENSE](LICENSE). `shell/fonts_inter.c` also carries Inter's OFL-1.1.
