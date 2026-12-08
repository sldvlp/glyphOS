# glyphOS

**An open operating system for Even Realities G1 smart glasses, where motion runs on the glasses themselves.**

<p align="center"><img src="docs/splash.gif" width="100%" alt="glyphOS boot splash, rendered by the core exactly as the glasses draw it"></p>
<p align="center"><img src="docs/shell.gif" width="100%" alt="The glyphOS shell: look up, then tap through Clock, Status, Motion, System and About"></p>

glyphOS replaces what the G1 shows when you look up with something you can change down to the last pixel. Its heart is the same idea as [Glyph CFW](https://github.com/gabrielevierti/glyph/blob/main/docs/CFW.md): a screen is a **display list**, a list of drawing calls whose coordinates can be small programs of time. The glasses keep the list and redraw it themselves, frame by frame, for as long as anything in it moves. A slide, a scroll, a bar filling up: sent once, played on the lens, at up to 90 frames a second.

> **Status: early, and never run on real glasses.** Everything here runs on the G1's real firmware in the [Renode G1 simulator](https://github.com/JohnRThomas/Even-G1-Simulator). Flashing custom firmware voids the warranty and can brick an arm: read [Flashing real glasses](#flashing-real-glasses) first.

## What it does

| | |
|---|---|
| **Boot splash** | A three-second animation on both lenses, as they start. |
| **Shell** | Look up and it rises into view. Tap the touch bar to slide through the pages: **Clock**, **Status** (battery, lens, phone), **Motion** (a sixteen-bar equaliser, twenty seconds from one list), **System**, **About**. Look down and it goes away. |
| **System page** | For developers: uptime, the time to draw and send a frame, free memory in the firmware's heap and in the heap glyphOS borrows from, link messages received. |
| **glyphOS link** | Draw on the lens from a phone or a computer over Bluetooth, with Glyph CFW's draw protocol: upload images and lists, present one, and it plays on the glasses. [`tools/glyph_link.py`](tools/glyph_link.py) builds the packets; anything that writes to the G1's Bluetooth UART can send them. |
| **Display server** | Plays the list on screen every 11 ms while something moves and sleeps when nothing does. Only the panel rows a frame changed are sent. |
| **Everything else** | Notifications, Even AI, navigation, teleprompter and the Even app keep working: glyphOS takes the screen you see when you look up, and leaves the rest of the firmware alone. |

## How it works

```
 phone / computer ──BLE──▶ link (0xA7 writes) ──┐
                                                ▼
 head up / tap ──▶ firmware's display thread ──▶ events ──▶ display server (its own thread)
                                                              │  shell builds display lists
                                                              │  core plays them, 90 fps max
                                                              ▼
                                             JBD013 panel buffer ──SPI──▶ micro-LED
```

| | |
|---|---|
| [`core/`](core) | The engine, plain C with no dependencies. `gx_expr` is the expression machine (typed i32/f32 stack, `time()`, easing curves, `lerp`); `gx_list` draws display lists (rounded rectangles, lines, images, copies, moving clips, nested lists, stereo depth) straight into the panel's 4-bit format; `gx_build` builds lists in C (`gx_anim()` is Glyph's `Tween`). |
| [`shell/`](shell) | The splash, the pages, and text in display lists using the fonts already in the G1's flash. |
| [`port/g1/`](port/g1) | The G1 bridge: panel, display server, link, memory, and [`firmware.patch`](port/g1/firmware.patch), the 36 lines that hook glyphOS into the firmware. |
| [`sim/`](sim) | [`renode-turbo.patch`](sim/renode-turbo.patch) for the simulator (see [Simulator speed](#simulator-speed)). |
| [`tools/`](tools) | `glyph_link.py` (link packets), `preview` and `shell_preview` (render scenes on a computer, as the glasses would), `film.py` (GIFs), `video.py` (the simulator's recordings to an MP4), `mkimage.py` (text and art to 4-bit images). |
| [`tests/`](tests) | The core against Glyph CFW's own reference renderer, and the link end to end. |

### Same pixels as Glyph

`make test` generates thousands of random expressions and scenes with Glyph CFW's TypeScript code, the code that previews what custom firmware draws, and replays them through the C core. Every value and every frame must match bit for bit:

```
expressions: 8200 programs, 0 mismatches
scenes:      600 scenes, 5400 frames (3606 moving, 504 refused), 0 mismatches
```

Eight seeds so far: 65,600 programs and 43,200 frames, no difference. Anything Glyph builds for custom firmware draws the same on glyphOS, and Glyph's preview is glyphOS's preview.

### Small, because it has to be

The stock firmware fills 99% of the app slot and leaves almost no RAM, so glyphOS is built around that:

- **Code**: about 9 KB for the core; with the shell, the link and the port the firmware grows from 961 KB to 970 KB of a 982 KB slot. Turning off the kernel's debug asserts (a release build) pays for it.
- **Static RAM**: about 0.3 KB more than the stock firmware. The firmware's own heap ends at the 448 KB mark and its boot allocations, the 64 KB panel buffer among them, leave nothing to spare. glyphOS borrows from Zephyr's separate system heap only while the splash, the shell or the link is up, and gives it back when you look down.
- **No frame buffer of its own**: it draws in the panel's. Art and fonts are drawn from flash where they are, never copied.
- **One thread**: the display server has an 8 KB stack taken from the system heap, not static RAM, and logs its deepest use as a warning. Not the firmware's main thread: on the master lens the stock firmware streams the microphone from it while the dashboard is open.

## Reproduce it

Tested on macOS (Apple silicon) and Linux x86_64.

### 1. Workspace

```sh
git clone https://github.com/gabrielevierti/glyphos.git
cd glyphos
scripts/setup.sh
```

This clones the [reconstructed G1 firmware](https://github.com/JohnRThomas/Even-G1-Firmware) and the [simulator](https://github.com/JohnRThomas/Even-G1-Simulator) into `work/`, at the commits glyphOS is built against, and applies glyphOS's patches. The firmware builds glyphOS from `work/Even-G1-Firmware/glyphos`, a link back to this repository.

Folders that stay on your machine and out of git:

| Folder | What it holds |
|---|---|
| `work/` | The firmware and simulator clones (`scripts/setup.sh`), builds, recordings |
| `work/vendor/` | Reference images: the official Even 1.5.6 update and the unmodified open firmware 1.6.6. Never publish the official one |
| `out/` | Built updates ready to run, one per version (`glyphos-<version>_dfu_application.zip`) |

### 2. Build

The firmware needs **nRF Connect SDK v2.5.1** exactly (the project refuses others).

**macOS (or any OS), VS Code:**
1. Install VS Code and the **nRF Connect for VS Code Extension Pack**.
2. In the nRF Connect panel: *Manage toolchains* → install **v2.5.1**; *Manage SDKs* → install **v2.5.1**.
3. *Open an existing application* → `work/Even-G1-Firmware`.
4. Under it, *Add build configuration*: SDK v2.5.1, toolchain v2.5.1, board `nrf5340dk_nrf5340_cpuapp`, then *Build Configuration* (after any change to `prj.conf`, a *Pristine Build*).

**Linux, command line:**
```sh
scripts/ncs-linux.sh ~/ncs && source ~/ncs/env.sh
scripts/build.sh pristine
```

Either way the result is `work/Even-G1-Firmware/dfu_application_1.6.6.zip`, the same update package the Even app installs.

### 3. Run it in the simulator

Install **Renode 1.17.0** exactly ([releases](https://github.com/renode/renode/releases/tag/v1.17.0); 1.17.1 changed an API the simulator's models use). On macOS, after moving it to Applications: `xattr -dr com.apple.quarantine /Applications/Renode.app`.

```sh
scripts/sim.sh
```

Open http://127.0.0.1:8340 once the link is printed (the first start compiles the simulator's hardware models and takes a minute).

1. Both lenses play the splash, then go dark.
2. **head-up**: the shell rises into view.
3. **touch bar** (press, release): the next page slides in.
4. **head-down**: the shell goes away.

### 4. Record what the lenses show

```sh
scripts/record.sh firmware.zip                # 23 s of emulated time -> work/record/*.frames
python3 tools/video.py work/record demo.mp4   # both lenses side by side, real time (numpy, Pillow, ffmpeg)
```

`record.sh` boots the firmware, looks up at 3 s, taps through the five pages from 10 s
and looks down at 20 s; every frame each lens shows is kept, pixel for pixel.

### 4. Draw on the lens over the link

With the shell open, print the demo's packets:

```sh
python3 tools/glyph_link.py demo
```

Paste each line, in order, into the box under a lens's phone console. Each is answered `a7 <seq> 00`; after the last, a card slides onto the lens, a line draws itself under it and a dot swings along it. A tap goes back to the shell. The protocol is in [`port/g1/link.h`](port/g1/link.h).

### 5. Tests and previews (no glasses, no simulator)

```sh
make test-link                      # link: writes -> messages -> frames
make test                           # core vs Glyph CFW (needs ../glyph and Node)
make splash                         # docs/splash.gif
make shell FW=work/Even-G1-Firmware # docs/shell.gif, with the G1's own fonts
```

## Simulator speed

The simulator runs the real firmware, instruction by instruction, on four emulated cores. Two things make it slow:

1. **The time quantum.** The four cores are brought back in step every 50 µs of virtual time (100 µs without a phone), because the firmware's Bluetooth controller checks its radio timing to the microsecond. Every step has a fixed cost. `PHONE=0 scripts/sim.sh` doubles the quantum when you do not need the phone.
2. **The frame recording**, which is how the browser sees the panel. The firmware writes the panel a row at a time, and the panel model wrote a line per row: a SHA-1 and a deflate of the whole 150 KB framebuffer, so up to 200 of each per animated frame. [`sim/renode-turbo.patch`](sim/renode-turbo.patch), applied by `setup.sh`, records once per panel update instead (at the SYNC the firmware sends after each one), compresses with the fastest setting and moves the per-command log lines to debug level. The panel shows the same thing. `RecordOnSync false` and `FastCompression false` on `spim_a.jbd` bring the old behaviour back.

`scripts/bench.sh` times 8 s of emulation three ways (idle, with a phone, with a head-up and a tap); run it before and after a change. On a Mac, check that Renode is the arm64 build: under Rosetta it is slower again.

## What is verified, and how

| | |
|---|---|
| Core = Glyph CFW, value for value, pixel for pixel | `make test`: 65,600 random programs, 43,200 random frames |
| Link: writes reassembled, applied, drawn; Python packets accepted | `make test-link`, and `glyph_link.py` output fed through the C link |
| Firmware builds from scratch with glyphOS | `scripts/setup.sh` + `scripts/build.sh` in an empty directory |
| Splash on the real firmware | seen in the simulator, both lenses |
| Shell on the real firmware | in the simulator: no crash, pages on the slave lens (0.2). 0.2.2 runs the display server on its own thread with an 8 KB stack: to be checked |
| System page, link on the real firmware | **to be run in the simulator** |
| `renode-turbo.patch` | **not yet measured** |
| Real glasses | **never** |

## Flashing real glasses

The G1's bootloader is MCUboot, overwrite-only, and checks an RSA-2048 signature. Even's own update images are signed with **MCUboot's public development key** (check with `python3 tools/check_keyhash.py <official zip>`), so the bootloader accepts images built here. That also means:

- **There is no going back** once an arm reboots into a new image. If it does not bring Bluetooth up, only SWD (opening the arm) recovers it. Have an [nRF5340 DK](https://www.nordicsemi.com/Products/Development-hardware/nRF5340-DK) first: its on-board J-Link programs external targets.
- Losing power while the bootloader copies can brick an arm even with a good image. Charge both arms.
- Flash one arm, check it, then the other. App and network cores go together.

[Even-G1-OTA](https://github.com/JohnRThomas/Even-G1-OTA) flashes over Bluetooth from a computer; it has not been run against real glasses either. Since the Even app installs any zip signed with that key, handing it this one in place of an official update would also work, with the same risks.

## Roadmap

1. ~~Boot splash~~ ✓
2. ~~Shell, display server, System page~~ ✓ (in the simulator next)
3. ~~glyphOS link~~ ✓
4. **Both lenses from one list**: today each lens builds the same screens itself; the master should send its lists to the slave.
5. **Assets in external flash**: fonts and art in the G1's 32 MB QSPI flash instead of the app slot, and fonts of glyphOS's own.
6. **Gestures**: double and triple taps, the second touch bar, head tilt as a scroll.
7. **Apps**: notifications, navigation and the teleprompter as glyphOS screens; apps that live on the phone and draw over the link.

## Credits

- [Glyph](https://github.com/gabrielevierti/glyph) and its CFW module: the display-list protocol, the motion model, the reference renderer.
- [g2flash](https://github.com/jimrandomh/g2flash) and [Faceclaw](https://github.com/jimrandomh/faceclaw): where that protocol comes from, on the G2.
- [JohnRThomas](https://github.com/JohnRThomas): the reconstructed G1 firmware, the simulator and the OTA tool this stands on.
- Splash set in [Inter](https://rsms.me/inter/) (SIL Open Font License 1.1). The shell's text uses the fonts already in the G1's firmware, which this repository does not include.

## Licence

GPL-3.0-or-later, like Glyph CFW and g2flash, whose protocol it speaks. See [LICENSE](LICENSE).

The reconstructed firmware glyphOS runs inside has no licence file yet: this repository carries only patches against it, never its code, and never Even's own firmware images.
