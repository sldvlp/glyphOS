// SPDX-License-Identifier: GPL-3.0-or-later
// Turn by turn, from the phone's GPS: the next turn, how far it is, the road, your speed and the
// limit. Where to: the phone app's Navigator page, or the Assistant ("take me to ...").
// Car, bike or on foot. Tap: car / bike / foot. Double tap: stop.
import type { App, Screen, UI } from "../../runtime/src/api.ts";
import { navigation, type LonLat, type Mode, type Step } from "../../runtime/src/nav.ts";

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
    s.box(cx - 16, cy - 16, 32, 32, { fill: 0, border: 15, radius: 16 });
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
    s.box(cx - 14, cy - 4, 28, 28, { fill: 0, border: 15, radius: 14 });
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

const clockAt = (secs: number) => {
  const d = new Date(Date.now() + secs * 1000);
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/** The way still to go, a thin line along the bottom that fills as you get there. */
function progress(s: Screen, p: number): void {
  s.box(40, 174, 560, 2, { fill: 3, radius: 1 });
  const w = Math.round(560 * Math.max(0, Math.min(1, p)));
  if (w > 2) s.box(40, 174, w, 2, { fill: 14, radius: 1 });
  s.box(40 + Math.max(0, w - 4), 171, 8, 8, { fill: 15, radius: 4 });
}

/** On foot: a dial pointing to the next turn (from the way you face, or from north). */
function compass(s: Screen, cx: number, cy: number, r: number, toward: number | null, heading: number | null): void {
  s.box(cx - r, cy - r, 2 * r, 2 * r, { fill: 0, border: 7, radius: r });
  if (heading == null) s.text("N", cx, cy - r + 3, { font: "small", center: true, level: 7 });
  if (toward == null) return;
  const a = (((toward - (heading ?? 0)) * Math.PI) / 180);
  const tx = cx + Math.sin(a) * (r - 6), ty = cy - Math.cos(a) * (r - 6);
  const bx = cx - Math.sin(a) * (r - 14), by = cy + Math.cos(a) * (r - 14);
  for (let d = -1; d <= 1; d++) s.line(Math.round(bx + d), Math.round(by), Math.round(tx + d), Math.round(ty), 15);
  s.box(Math.round(tx) - 4, Math.round(ty) - 4, 8, 8, { fill: 15, radius: 4 });
}

/** Where things are on the map view: the route's box, fitted into x 40..420, y 46..170 (north up). */
let frame: { lon0: number; lat0: number; k: number; kx: number; ox: number; oy: number } | null = null;
let lastDot: [number, number] | null = null;
let lastStep = "";
let headUp = false;
let fitted: LonLat[] | null = null;

function fit(line: LonLat[]): void {
  if (!line.length) { frame = null; return; }
  let lo0 = Infinity, lo1 = -Infinity, la0 = Infinity, la1 = -Infinity;
  for (const [lo, la] of line) { lo0 = Math.min(lo0, lo); lo1 = Math.max(lo1, lo); la0 = Math.min(la0, la); la1 = Math.max(la1, la); }
  const kx = Math.cos(((la0 + la1) / 2) * Math.PI / 180);
  const w = Math.max(1e-6, (lo1 - lo0) * kx), h = Math.max(1e-6, la1 - la0);
  const k = Math.min(360 / w, 112 / h);
  frame = { lon0: lo0, lat0: la1, k, kx, ox: 50 + (360 - w * k) / 2, oy: 52 + (112 - h * k) / 2 };
}
const at = ([lo, la]: LonLat): [number, number] =>
  frame ? [Math.round(frame.ox + (lo - frame.lon0) * frame.kx * frame.k), Math.round(frame.oy + (frame.lat0 - la) * frame.k)] : [0, 0];

/** Looking up: the whole way, where you are on it (moving there smoothly), the destination. */
function mapView(ui: UI, s: Screen): void {
  const n = navigation.state, line = navigation.path;
  if (!frame || line !== fitted) { fit(line); fitted = line; }
  // At most ~80 points (the glasses draw lines, not paths).
  const step = Math.max(1, Math.ceil(line.length / 80));
  const pts = line.filter((_, i) => i % step === 0 || i === line.length - 1).map(at);
  // The streets around, dim, under the way (clipped to the map's part of the screen).
  let budget = 360; // lines: the glasses' list has room for so many
  for (const road of navigation.roads) {
    if (budget <= 0) break;
    const rp = road.map(at);
    for (let i = 1; i < rp.length; i++) {
      const [x0, y0] = rp[i - 1], [x1, y1] = rp[i];
      if (Math.min(x0, x1) < 40 || Math.max(x0, x1) > 430 || Math.min(y0, y1) < 46 || Math.max(y0, y1) > 172) continue;
      if ((x0 - x1) ** 2 + (y0 - y1) ** 2 < 4) continue; // too short to see
      s.line(x0, y0, x1, y1, 3);
      budget--;
    }
  }
  const doneUpTo = Math.round(pts.length * n.progress);
  for (let i = 1; i < pts.length; i++) {
    const lv = i <= doneUpTo ? 4 : 14;
    s.line(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], lv);
    s.line(pts[i - 1][0], pts[i - 1][1] + 1, pts[i][0], pts[i][1] + 1, lv);
  }
  if (pts.length) {
    const [ex, ey] = pts[pts.length - 1];
    s.box(ex - 7, ey - 7, 14, 14, { fill: 0, border: 15, radius: 7 });
    s.box(ex - 2, ey - 2, 4, 4, { fill: 15, radius: 2 });
  }
  if (n.position) {
    const [x, y] = at([n.position.longitude, n.position.latitude]);
    const [fx, fy] = lastDot ?? [x, y];
    lastDot = [x, y];
    // You: a dot that glides to where you are now, and a ring that breathes around it.
    const mx = ui.move(fx, x, 900, { curve: "outCubic" }), my = ui.move(fy, y, 900, { curve: "outCubic" });
    s.box(mx.sub(10), my.sub(10), 20, 20, { fill: 0, border: 6, radius: 10 });
    s.box(mx.sub(5), my.sub(5), 10, 10, { fill: 15, radius: 5 });
  }
  // The right: when you get there, how far, how long.
  s.box(440, 50, 1, 116, { fill: 3 });
  s.text("ARRIVE", 460, 50, { font: "small", level: 6 });
  s.text(clockAt(n.eta), 460, 66, { level: 15 });
  s.text("LEFT", 460, 104, { font: "small", level: 6 });
  s.text(metres(n.remaining), 460, 120, { font: "small", level: 12 });
  s.text(minutes(n.eta).toUpperCase(), 460, 140, { font: "small", level: 12 });
}

/** Looking ahead (head down): the next turn, big, sliding in when it changes; your speed or a compass. */
function turnView(ui: UI, s: Screen): void {
  const n = navigation.state;
  if (n.error && !n.next) {
    s.text(n.error, 40, 80, { level: 12 });
  } else if (n.next) {
    const id = `${n.next.type}|${n.next.modifier}|${n.next.name}|${n.next.at.join()}`;
    const fresh = id !== lastStep;
    lastStep = id;
    const slide = (x: number, d = 0) => (fresh ? ui.move(x + 40, x, 420, { delay: d, curve: "outCubic" }) : x);
    arrow(s, n.next, 84, 104);
    const [num, unit] = metres(n.toNext).split(" ");
    s.text(num, slide(150), 46, { font: "digits", level: 15 });
    s.text(unit.toUpperCase(), slide(150 + ui.measure(num, "digits") + 8), 70, { font: "small", level: 9 });
    s.text(say(n.next), slide(150, 60), 92, { level: 15 });
    if (n.next.name) s.text(n.next.name.slice(0, 26), slide(150, 110), 122, { font: "small", level: 9 });
    if (n.then) s.text(`THEN ${say(n.then).toUpperCase()}`, 150, 146, { font: "small", level: 7 });
  } else if (n.routing) {
    s.text("Finding the way", 40, 80, { level: 10 });
  }
  s.box(470, 50, 1, 112, { fill: 3 });
  if (n.mode === "foot") {
    compass(s, 535, 98, 38, n.bearing, n.heading);
    s.text(`${minutes(n.eta).toUpperCase()}`, 535, 146, { font: "small", center: true, level: 9 });
  } else {
    const over = n.mode === "car" && n.limit != null && n.speed != null && n.speed > n.limit + 3;
    s.text(n.speed != null ? String(n.speed) : "--", 535, 52, { font: "digits", center: true, level: over ? 15 : 12 });
    s.text("KM/H", 535, 96, { font: "small", center: true, level: 6 });
    if (n.mode === "car" && n.limit != null) {
      s.box(512, 116, 46, 46, { fill: 0, border: 15, radius: 23 });
      s.box(514, 118, 42, 42, { fill: 0, border: 15, radius: 21 });
      s.text(String(n.limit), 535, 131, { font: "small", center: true, level: 15 });
    } else {
      s.text(minutes(n.eta).toUpperCase(), 535, 128, { font: "small", center: true, level: 9 });
      s.text("LEFT", 535, 146, { font: "small", center: true, level: 5 });
    }
  }
}

function draw(ui: UI): void {
  lastDraw = Date.now();
  const n = navigation.state;
  const s = ui.screen();
  if (!navigation.available) {
    s.header("Navigator", "");
    s.text("Navigation runs in the phone app", 320, 76, { center: true });
    s.text("it needs the phone's GPS", 320, 110, { center: true, font: "small", level: 7 });
    ui.show(s);
    return;
  }
  if (!n.active && n.routing) {
    // Preparing: the destination, and a light running round a ring while the way is found.
    s.header("Navigator", n.mode === "foot" ? "WALK" : n.mode.toUpperCase());
    // "Preparing your route" and its dots after it; the destination; a road being drawn under them.
    const word = "Preparing your route", w = ui.measure(word), x0 = Math.round(320 - (w + 46) / 2);
    s.text(word, x0, 62, { level: 15 });
    for (let i = 0; i < 3; i++) s.box(x0 + w + 10 + i * 13, ui.wave(82, 72, 900, { phase: -i * 150 }), 6, 6, { fill: 15, radius: 3 });
    s.text(n.destination.slice(0, 40), 320, 100, { center: true, font: "small", level: 9 });
    s.box(200, 140, 240, 2, { fill: 3, radius: 1 });
    s.box(200, 140, 240, 2, { fill: 14, radius: 1, clip: { x: 200, y: 136, width: ui.wave(0, 240, 2400), height: 10 } });
    ui.show(s);
    return;
  }
  if (!n.active) {
    s.header("Navigator", n.speed != null ? `${n.speed} KM/H` : "");
    if (n.error) s.text(n.error, 320, 160, { center: true, font: "small", level: 10 });
    s.text("Where to?", 320, 52, { center: true });
    const names: Record<Mode, string> = { car: "CAR", bike: "BIKE", foot: "WALK" };
    MODES.forEach((m, i) => {
      const x = 160 + i * 120, on = m === n.mode;
      s.box(x, 96, 100, 34, { fill: on ? 14 : 0, border: on ? 14 : 4, radius: 17 });
      s.text(names[m], x + 50, 106, { font: "small", center: true, level: on ? 0 : 8 });
    });
    s.text("say \"take me to ...\" to the assistant, or choose on the phone", 320, 146, { center: true, font: "small", level: 6 });
    s.hints(["tap", "car / bike / walk"], ["hold", "carousel"]);
    ui.show(s);
    return;
  }
  s.header(n.destination.slice(0, 26), n.arrived ? "ARRIVED" : `${metres(n.remaining)}  ·  ${clockAt(n.eta)}`);
  if (n.arrived) {
    s.box(60, 70, 56, 56, { fill: 0, border: 15, radius: 28 });
    s.line(74, 98, 84, 110, 15); s.line(84, 110, 104, 84, 15);
    s.line(74, 99, 84, 111, 15); s.line(84, 111, 104, 85, 15);
    s.text("You are there", 140, 70, { level: 15 });
    s.text(n.destination.slice(0, 34), 140, 104, { level: 9 });
    s.hints(["double", "stop"]);
    ui.show(s);
    return;
  }
  if (headUp && navigation.path.length) mapView(ui, s); else turnView(ui, s);
  progress(s, n.progress);
  ui.show(s);
}

export default {
  name: "Navigator",
  start(ui) {
    view = ui;
    frame = null;
    lastDot = null;
    lastStep = "";
    headUp = false;
    draw(ui);
    // Redrawn as you move, at most twice a second (the glasses' link is not a video feed).
    let wasActive = navigation.state.active;
    off ??= navigation.on(() => {
      const n = navigation.state;
      // Navigation over (stopped here, on the phone or by the assistant): back to the Dashboard.
      if (wasActive && !n.active) { wasActive = false; view?.open("Dashboard"); return; }
      if (n.active && !wasActive) { frame = null; lastDot = null; }
      wasActive = n.active;
      if (view && Date.now() - lastDraw > 900) draw(view);
    });
    ui.every(1000, () => draw(ui));
  },
  input(gesture, ui) {
    const n = navigation.state;
    if (gesture === "tap") {
      if (n.active) { headUp = !headUp; draw(ui); return; } // the map / the turn, without looking up
      n.mode = MODES[(MODES.indexOf(n.mode) + 1) % MODES.length];
      draw(ui);
    } else if (gesture === "double" && n.active) {
      navigation.stop(); // the Dashboard comes back (below)
    }
  },
  head(up, ui) {
    if (up === headUp) return;
    headUp = up; // remembered also before going: the map as soon as it goes, if looking up
    if (navigation.state.active) draw(ui);
  },
  stop() {
    view = null;
    off?.();
    off = null;
  },
} satisfies App;
