// SPDX-License-Identifier: GPL-3.0-or-later
// Turn by turn, from the phone's GPS: the next turn, how far it is, the road, your speed and the
// limit. Where to: the phone app's Navigator page, or the Assistant ("take me to ...").
// Car, bike or on foot. Tap: car / bike / foot. Double tap: stop.
import type { App, Screen, UI } from "../../runtime/src/api.ts";
import { navigation, type Mode, type Step } from "../../runtime/src/nav.ts";

const MODES: Mode[] = ["car", "bike", "foot"];
let view: UI | null = null;
let off: (() => void) | null = null;
let lastDraw = 0;

const metres = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(m >= 10_000 ? 0 : 1)} km` : `${Math.max(0, Math.round(m / 10) * 10)} m`);
const minutes = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : `${Math.max(1, Math.round(s / 60))} min`);

/** The maneuver as an arrow: a stem from below, and a head pointing where to go. */
function arrow(s: Screen, step: Step, cx: number, cy: number): void {
  const thick = (x0: number, y0: number, x1: number, y1: number) => {
    for (let d = -2; d <= 2; d++) {
      const horizontal = Math.abs(x1 - x0) > Math.abs(y1 - y0);
      s.line(x0 + (horizontal ? 0 : d), y0 + (horizontal ? d : 0), x1 + (horizontal ? 0 : d), y1 + (horizontal ? d : 0), 15);
    }
  };
  const head = (x: number, y: number, dx: number, dy: number) => {
    const n = Math.hypot(dx, dy) || 1, ux = dx / n, uy = dy / n;
    for (let k = 0; k < 14; k++) {
      const bx = x - ux * k, by = y - uy * k, w = k * 0.8;
      s.line(Math.round(bx - uy * w), Math.round(by + ux * w), Math.round(bx + uy * w), Math.round(by - ux * w), 15);
    }
  };
  if (step.type === "arrive") {
    s.box(cx - 16, cy - 16, 32, 32, { border: 15, radius: 16 });
    s.box(cx - 6, cy - 6, 12, 12, { fill: 15, radius: 6 });
    return;
  }
  const m = step.modifier;
  const dir = m.includes("left") ? -1 : m.includes("right") ? 1 : 0;
  if (m === "uturn") {
    thick(cx + 12, cy + 30, cx + 12, cy - 18);
    thick(cx + 12, cy - 18, cx - 12, cy - 18);
    thick(cx - 12, cy - 18, cx - 12, cy + 10);
    head(cx - 12, cy + 24, 0, 1);
    return;
  }
  if (step.type === "roundabout" || step.type === "rotary") {
    s.box(cx - 14, cy - 4, 28, 28, { border: 15, radius: 14 });
    thick(cx, cy + 40, cx, cy + 24);
    thick(cx + dir * 14, cy + 10, cx + dir * 34, cy - 14);
    head(cx + dir * 38, cy - 19, dir, -1.2);
    if (step.exit) s.text(String(step.exit), cx, cy + 2, { font: "small", center: true, level: 15 });
    return;
  }
  const sharp = m.includes("sharp"), slight = m.includes("slight");
  thick(cx, cy + 34, cx, cy - (dir ? 0 : 18));
  if (!dir) { head(cx, cy - 34, 0, -1); return; }
  const ex = cx + dir * (slight ? 22 : 34), ey = cy - (slight ? 26 : sharp ? -14 : 0);
  thick(cx, cy, ex, ey);
  head(ex + dir * 12 * (slight ? 0.6 : 1), ey - (slight ? 12 : sharp ? -10 : 0), dir * (slight ? 0.6 : 1), slight ? -1 : sharp ? 0.8 : 0);
}

function say(step: Step): string {
  const m = step.modifier;
  const turn = m === "straight" ? "Straight on" : m === "uturn" ? "U-turn" : `${m[0].toUpperCase()}${m.slice(1)}`;
  if (step.type === "arrive") return "Arrived";
  if (step.type === "roundabout" || step.type === "rotary") return step.exit ? `Roundabout, exit ${step.exit}` : "Roundabout";
  if (step.type === "merge") return "Merge";
  if (step.type === "fork") return `Keep ${m.includes("left") ? "left" : "right"}`;
  return turn;
}

function draw(ui: UI): void {
  lastDraw = Date.now();
  const n = navigation.state;
  const s = ui.screen();
  if (!navigation.available) {
    s.header("Navigator", "");
    s.text("Navigation runs in the phone app", 320, 76, { center: true });
    s.text("it needs the phone's GPS", 320, 110, { center: true, font: "small", level: 7 });
  } else if (!n.active) {
    s.header("Navigator", n.mode.toUpperCase());
    s.text("Where to?", 320, 60, { center: true });
    s.text("the phone app, or the Assistant: \"take me to ...\"", 320, 100, { center: true, font: "small", level: 7 });
    if (n.speed != null) s.text(`${n.speed} km/h`, 320, 130, { center: true, font: "small", level: 10 });
    s.hints(["tap", "car / bike / foot"], ["hold", "carousel"]);
  } else {
    s.header(n.destination.slice(0, 28), n.arrived ? "ARRIVED" : `${metres(n.remaining)}  ${minutes(n.eta)}`);
    if (n.error && !n.next) {
      s.text(n.error, 40, 80, { level: 12 });
    } else if (n.next) {
      arrow(s, n.next, 90, 108);
      s.text(n.arrived ? "" : metres(n.toNext), 160, 52, { font: "digits", level: 15 });
      s.text(say(n.next), 160, 100, { level: 15 });
      s.text(n.next.name.slice(0, 30), 160, 132, { level: 9 });
      if (n.then) s.text(`then ${say(n.then).toLowerCase()}`, 160, 162, { font: "small", level: 7 });
    } else if (n.routing) {
      s.text("Finding the way...", 40, 80, { level: 10 });
    }
    // Speed, and the limit in a ring (bright when over it).
    if (n.speed != null) {
      const over = n.limit != null && n.speed > n.limit + 3;
      s.text(String(n.speed), 560, 56, { font: "digits", center: true, level: over ? 15 : 12 });
      s.text("KM/H", 560, 100, { font: "small", center: true, level: 6 });
    }
    if (n.limit != null && n.mode === "car") {
      s.box(536, 120, 48, 48, { border: 15, radius: 24 });
      s.text(String(n.limit), 560, 134, { font: "small", center: true, level: 15 });
    }
  }
  ui.show(s);
}

export default {
  name: "Navigator",
  start(ui) {
    view = ui;
    draw(ui);
    // Redrawn as you move, at most twice a second (the glasses' link is not a video feed).
    off ??= navigation.on(() => {
      if (view && Date.now() - lastDraw > 500) draw(view);
    });
    ui.every(1000, () => draw(ui));
  },
  input(gesture, ui) {
    const n = navigation.state;
    if (gesture === "tap") {
      n.mode = MODES[(MODES.indexOf(n.mode) + 1) % MODES.length];
      if (n.active && n.destination) navigation.go(n.destination, n.mode);
      draw(ui);
    } else if (gesture === "double" && n.active) {
      navigation.stop();
      draw(ui);
    }
  },
  stop() {
    view = null;
    off?.();
    off = null;
  },
} satisfies App;
