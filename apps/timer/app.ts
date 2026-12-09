// SPDX-License-Identifier: GPL-3.0-or-later
// A timer, any length. Tap: start / pause. Double tap: the next length (stopped), or reset.
// Set it from the phone (any minutes) or ask the assistant ("a timer for 5 minutes"). When it
// rings it comes on show by itself, flashing, with the screen on; a tap stops it.
import type { App, UI } from "../../runtime/src/api.ts";
import { minutes, timer } from "../../runtime/src/timer.ts";

const LENGTHS = [1, 3, 5, 10, 15, 25, 30, 45, 60];
let view: UI | null = null;
let off: (() => void) | null = null;
let flash = false;

const clock = (ms: number) => {
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
};

function draw(ui: UI) {
  const t = timer.state;
  if (t.done) {
    // Rung: the whole screen, flashing (the glasses have no sound). A tap stops it.
    const s = ui.screen();
    s.text(t.label ? `TIME'S UP: ${t.label.toUpperCase()}` : "TIME'S UP", 320, 26, { center: true, level: flash ? 15 : 9 });
    s.text("00:00", 320, 62, { font: "clock", center: true, level: flash ? 15 : 4 });
    s.text(`${minutes(t.total).toUpperCase()} DONE`, 320, 146, { font: "small", center: true, level: 6 });
    s.hints(["tap", "stop"], ["double", "again"]);
    ui.show(s);
    return;
  }
  const s = ui.screen().header("Timer", `${t.label ? t.label.toUpperCase() + "  " : ""}${minutes(t.total)}`);
  s.text(clock(t.left), 320, 44, { font: "clock", center: true, level: 15 });
  const w = 560, now = Math.round((t.left / t.total) * w);
  s.box(40, 132, w, 4, { fill: 2, radius: 2 });
  if (now > 0) {
    s.box(40, 132, w, 4, {
      fill: t.running ? 13 : 7, radius: 2,
      clip: { x: 40, y: 128, width: t.running ? ui.move(now, 0, t.left) : now, height: 12 },
    });
  }
  if (!t.running && t.left < t.total) s.text("PAUSED", 320, 146, { font: "small", center: true, level: 7 });
  if (t.running) s.hints(["tap", "pause"], ["double", "reset"]);
  else s.hints(["tap", "start"], ["double", t.left < t.total ? "reset" : "next length"]);
  ui.show(s);
}

export default {
  name: "Timer",
  // What Juno can do with it ("cosa sai fare?" lists it).
  juno: {
    does: {"en": ["Timers of any length, counting at the top of every screen"], "it": ["Timer di qualsiasi durata, che contano in alto su ogni schermata"]},
    say: {"en": ["set a timer for 10 minutes", "how long is left?"], "it": ["mettimi un timer di 10 minuti", "quanto manca?"]},
  },
  start(ui) {
    view = ui;
    off?.();
    off = timer.on(() => view && draw(view));
    draw(ui);
    ui.every(1000, () => timer.state.running && draw(ui));
    ui.every(600, () => {
      if (!timer.state.done) return;
      flash = !flash; // ringing: it flashes until a tap
      draw(ui);
    });
  },
  input(gesture, ui) {
    const t = timer.state;
    if (gesture === "tap") {
      if (t.done) timer.reset();
      else if (t.running) timer.pause();
      else timer.start();
    } else if (gesture === "double") {
      if (t.done) timer.start();
      else if (t.running || t.left < t.total) timer.reset();
      else {
        const m = t.total / 60_000;
        const next = LENGTHS.find(l => l > m) ?? LENGTHS[0];
        timer.set(next * 60_000);
      }
    }
    draw(ui);
  },
  stop() {
    view = null; // the timer goes on; it rings wherever you are
    off?.();
    off = null;
  },
} satisfies App;
