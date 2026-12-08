# Changelog

## 0.2.2 (2026-12-08)

- The display server's stack is 8 KB, taken from the system heap when the dashboard first
  opens, instead of 3.5 KB of static RAM. 0.2.1 restarted both lenses at head-up. In the
  simulator the deepest use measured since is 1.9 KB, so the cause was more likely the
  3.5 KB less for newlib's heap than an overflow; static RAM is now back to the stock size.
- Logs the stack's deepest use (`glyphOS: stack peak`) as a warning.

## 0.2.1 (2026-12-08)

- Display server on a thread of its own (3.5 KB stack): on the master lens the stock
  firmware streams the microphone from the main thread while the dashboard is open,
  so glyphOS never ran there (seen in the simulator: the master's events piled up).

## 0.2 (2026-12-08)

- Shell: pages (Clock, Status, Motion, System, About), rising in on head-up, sliding on taps.
- System page: uptime, frame cost, free memory, link messages.
- glyphOS link: Glyph CFW's draw protocol over Bluetooth (0xA7 writes); `tools/glyph_link.py`.
- Memory borrowed from the system heap; lists built on glyphOS's own thread
  (fixes both lenses crashing at head-up: the shell ran on the display thread's stack).
- Static RAM down to about 1.5 KB; list buffer 8 KB, lent only while the shell is up.
- Simulator: `sim/renode-turbo.patch` (one recorded frame per panel update, fast compression, quieter logs).
- Scripts: `setup.sh`, `build.sh`, `ncs-linux.sh`, `sim.sh`, `bench.sh`.

## 0.1 (2026-12-08)

- Core: expressions and display lists, identical to Glyph CFW on random tests.
- Boot splash.
