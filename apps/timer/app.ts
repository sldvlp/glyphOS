// SPDX-License-Identifier: GPL-3.0-or-later
// A focus timer. Tap: start / pause. Double tap: reset, or (when stopped) the next length.
// The bar empties on the glasses by itself; the digits change once a second, a character at a time.
// When it is done you get a notification on the Dashboard, wherever you are.
import type { App, UI } from "../../runtime/src/api.ts";

const PRESETS = [
  { name: "Focus", min: 25, then: 1 },
  { name: "Break", min: 5, then: 0 },
  { name: "Long break", min: 15, then: 0 },
  { name: "Quick", min: 1, then: 0 },
];

let preset = 0;
let total = PRESETS[0].min * 60_000;
let left = total;           // while paused or stopped
let endsAt = 0;             // while running
let running = false;
let done = false;
let alarm: ReturnType<typeof setTimeout> | null = null;
let view: UI | null = null; // the UI on show, if any

const remaining = () => (running ? Math.max(0, endsAt - Date.now()) : left);
const clock = (ms: number) => {
  const s = Math.ceil(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

function setPreset(i: number) {
  preset = i;
  total = left = PRESETS[i].min * 60_000;
  running = false;
  done = false;
}

function finish(ui: UI) {
  running = false;
  done = true;
  left = 0;
  const p = PRESETS[preset];
  ui.notify(`${p.name} done (${p.min} min)${p.then !== preset ? ` - next: ${PRESETS[p.then].name}` : ""}`);
  if (view) draw(view);
}

function draw(ui: UI) {
  const p = PRESETS[preset];
  const ms = remaining();
  const s = ui.screen().header("Timer", `${p.name}  ${p.min} min`);
  s.text(done ? "00:00" : clock(ms), 320, 44, { font: "clock", center: true, level: done ? 8 : 15 });
  // The bar: what is left of the time. Running, it empties by itself on the glasses.
  const w = 560, now = Math.round((ms / total) * w);
  s.box(40, 132, w, 4, { fill: 2, radius: 2 });
  if (now > 0) {
    s.box(40, 132, w, 4, {
      fill: running ? 13 : 7, radius: 2,
      clip: { x: 40, y: 128, width: running ? ui.move(now, 0, ms) : now, height: 12 },
    });
  }
  if (done) s.text("DONE", 320, 146, { font: "small", center: true, level: 15 });
  else if (!running && left < total) s.text("PAUSED", 320, 146, { font: "small", center: true, level: 7 });
  if (running) s.hints(["tap", "pause"], ["double", "reset"]);
  else if (done) s.hints(["tap", `start ${PRESETS[p.then].name}`], ["double", "again"]);
  else s.hints(["tap", "start"], ["double", left < total ? "reset" : `next: ${PRESETS[(preset + 1) % PRESETS.length].name}`]);
  ui.show(s);
}

export default {
  name: "Timer",
  start(ui) {
    view = ui;
    draw(ui);
    ui.every(1000, () => running && draw(ui));
  },
  input(gesture, ui) {
    if (gesture === "tap") {
      if (done) setPreset(PRESETS[preset].then);
      if (running) {
        left = remaining();
        running = false;
        if (alarm) clearTimeout(alarm);
      } else {
        endsAt = Date.now() + left;
        running = true;
        // The end, whether or not the timer is on show.
        alarm = setTimeout(() => finish(ui), left);
      }
    } else {
      if (alarm) clearTimeout(alarm);
      if (running || left < total || done) setPreset(preset);
      else setPreset((preset + 1) % PRESETS.length);
    }
    draw(ui);
  },
  stop() {
    view = null; // keeps running; finish() notifies
  },
} satisfies App;
