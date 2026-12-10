// SPDX-License-Identifier: GPL-3.0-or-later
// Turn by turn, from the phone's GPS: the next turn, how far it is, the road, your speed and the
// limit. Where to: the phone app's Navigator page, or the Assistant ("take me to ...").
// Car, bike or on foot. Tap: car / bike / foot. Double tap: stop.
import type { App, Screen, UI } from "../../runtime/src/api.ts";
import { navigation, type LonLat, type Mode, type Step } from "../../runtime/src/nav.ts";
import { tr } from "../../runtime/src/lang.ts";

const MODES: Mode[] = ["car", "bike", "foot"];
let view: UI | null = null;
let off: (() => void) | null = null;
let lastDraw = 0;
let lastDest = "";
let lastRouting = false;
let headUp = false;
let lastStep = "";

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
  if (step.type === "roundabout" || step.type === "rotary") return step.exit ? `${tr("Roundabout")}, ${tr("exit")} ${step.exit}` : "Roundabout";
  if (step.type === "merge") return "Merge";
  if (step.type === "fork") return m.includes("left") ? "Keep left" : "Keep right";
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

/*
 * Looking up: the map around you, as a car's navigator draws it. The way ahead points up (the
 * route's own direction, steadier than the GPS's); you a triangle low in the middle; the way ahead
 * bright and thick, the way done dim; the streets around thin; the next turn a ring; the scale
 * from how you go (on foot ~200 m up to the top, by car ~600 m). Right: the next turn, when you
 * arrive, what is left.
 */
const MAP = { x0: 40, y0: 46, x1: 440, y1: 168 };
let heading = 0; // the map's "up", degrees from north, kept steady (10 degree steps)
let span = 0; // metres from you to the top of the map

/** Liang-Barsky: the part of a-b inside the map's box, or null. */
function clip(x0: number, y0: number, x1: number, y1: number): [number, number, number, number] | null {
  let t0 = 0, t1 = 1;
  const dx = x1 - x0, dy = y1 - y0;
  for (const [p, q] of [[-dx, x0 - MAP.x0], [dx, MAP.x1 - x0], [-dy, y0 - MAP.y0], [dy, MAP.y1 - y0]]) {
    if (p === 0) { if (q < 0) return null; continue; }
    const r = q / p;
    if (p < 0) { if (r > t1) return null; if (r > t0) t0 = r; } else { if (r < t0) return null; if (r < t1) t1 = r; }
  }
  return [Math.round(x0 + t0 * dx), Math.round(y0 + t0 * dy), Math.round(x0 + t1 * dx), Math.round(y0 + t1 * dy)];
}

/** Where on the line you are: the nearest segment, and the line's direction a little ahead. */
function onLine(line: LonLat[], here: LonLat): { seg: number; ahead: number } {
  const k = Math.cos((here[1] * Math.PI) / 180);
  let seg = 0, best = Infinity;
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, ay] = [line[i][0] * k, line[i][1]], [bx, by] = [line[i + 1][0] * k, line[i + 1][1]];
    const px = here[0] * k, py = here[1], dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
    const d = (ax + t * dx - px) ** 2 + (ay + t * dy - py) ** 2;
    if (d < best) { best = d; seg = i; }
  }
  // The direction to a point ~40 m ahead on the line.
  let j = seg + 1, m = 0;
  while (j < line.length - 1 && m < 40) { m += Math.hypot((line[j + 1][0] - line[j][0]) * k * 111320, (line[j + 1][1] - line[j][1]) * 110540); j++; }
  const from = line[seg], to = line[Math.min(j, line.length - 1)];
  const e = (to[0] - from[0]) * k, n = to[1] - from[1];
  return { seg, ahead: e || n ? ((Math.atan2(e, n) * 180) / Math.PI + 360) % 360 : heading };
}

function mapView(ui: UI, s: Screen): void {
  const n = navigation.state, line = navigation.path;
  const pos = n.position;
  const here: LonLat = pos ? [pos.longitude, pos.latitude] : line[0];
  const { seg, ahead } = onLine(line, here);
  // Steady: a new "up" only when the way turns by more than 20 degrees, in 10 degree steps.
  const diff = ((ahead - heading + 540) % 360) - 180;
  if (Math.abs(diff) > 20) heading = Math.round(ahead / 10) * 10;
  // The scale from the speed: walking ~200 m to the top, in town ~1 km, at 130 on the motorway ~2.3 km.
  const kmh = n.speed ?? (n.mode === "foot" ? 5 : n.mode === "bike" ? 15 : 30);
  const want = Math.max(150, Math.min(2500, 120 + kmh * 17));
  span = span ? span + (want - span) * 0.35 : want; // eased: no jump at each fix

  const cx = 240, cy = 150, k = (cy - MAP.y0) / span; // px per metre
  const kx = Math.cos((here[1] * Math.PI) / 180) * 111320, ky = 110540;
  const h = (heading * Math.PI) / 180, sin = Math.sin(h), cos = Math.cos(h);
  const xy = ([lo, la]: LonLat): [number, number] => {
    const e = (lo - here[0]) * kx, no = (la - here[1]) * ky;
    return [cx + (e * cos - no * sin) * k, cy - (e * sin + no * cos) * k];
  };
  const seg2 = (a: LonLat, b: LonLat, level: number, thick = false): boolean => {
    const [x0, y0] = xy(a), [x1, y1] = xy(b);
    const c = clip(x0, y0, x1, y1);
    if (!c || (c[0] - c[2]) ** 2 + (c[1] - c[3]) ** 2 < 2) return false;
    s.line(c[0], c[1], c[2], c[3], level);
    if (thick) { s.line(c[0] + 1, c[1], c[2] + 1, c[3], level); s.line(c[0], c[1] + 1, c[2], c[3] + 1, level); }
    return true;
  };
  // The streets around: thin and dim (the list has room for so many lines).
  let budget = 260;
  for (const road of navigation.roads) {
    for (let i = 1; i < road.length && budget > 0; i++) if (seg2(road[i - 1], road[i], 3)) budget--;
    if (budget <= 0) break;
  }
  // The way: done dim, ahead bright and thick.
  let lines = 0;
  for (let i = Math.max(1, seg - 40); i <= seg && i < line.length; i++) seg2(line[i - 1], line[i], 5);
  for (let i = seg + 1; i < line.length && lines < 90; i++) if (seg2(line[i - 1], line[i], 15, true)) lines++;
  // The next turn: a ring where it is (if it is on the map).
  if (n.next && n.next.type !== "arrive") {
    const [tx, ty] = xy(n.next.at);
    if (tx > MAP.x0 + 8 && tx < MAP.x1 - 8 && ty > MAP.y0 + 8 && ty < MAP.y1 - 8) {
      s.box(Math.round(tx) - 6, Math.round(ty) - 6, 12, 12, { fill: 0, border: 15, radius: 6 });
    }
  }
  const end = line[line.length - 1];
  if (end) {
    const [ex, ey] = xy(end);
    if (ex > MAP.x0 + 8 && ex < MAP.x1 - 8 && ey > MAP.y0 + 8 && ey < MAP.y1 - 8) {
      s.box(Math.round(ex) - 7, Math.round(ey) - 7, 14, 14, { fill: 0, border: 15, radius: 7 });
      s.box(Math.round(ex) - 3, Math.round(ey) - 3, 6, 6, { fill: 15, radius: 3 });
    }
  }
  // You: a solid triangle pointing up (the way ahead), on a black disc so the lines stop at it.
  s.box(cx - 13, cy - 13, 26, 26, { fill: 0, radius: 13 });
  for (let r = 0; r < 18; r++) {
    const w = Math.round((r / 17) * 8);
    s.line(cx - w, cy - 10 + r, cx + w, cy - 10 + r, 15);
  }
  s.line(cx - 8, cy + 7, cx, cy + 3, 0); s.line(cx + 8, cy + 7, cx, cy + 3, 0);
  // North, small, at the top left (the map turns with the way).
  const nx = MAP.x0 + 14, ny = MAP.y0 + 14;
  s.box(nx - 11, ny - 11, 22, 22, { fill: 0, border: 4, radius: 11 });
  s.line(nx, ny, Math.round(nx - Math.sin(h) * 8), Math.round(ny - Math.cos(h) * 8), 12);
  // The right: the next turn, when you get there, what is left.
  s.box(456, 50, 1, 116, { fill: 3 });
  if (n.next) {
    arrowSmall(s, n.next, 490, 74);
    s.text(metres(n.toNext), 520, 62, { font: "small", level: 15 });
  }
  s.text("ARRIVE", 472, 108, { font: "small", level: 6 });
  s.text(clockAt(n.eta), 472, 122, { level: 15 });
  s.text(`${metres(n.remaining)}  ${minutes(n.eta)}`.toUpperCase(), 472, 152, { font: "small", level: 9 });
}

/** The next turn as a small arrow (for the map's side). */
function arrowSmall(s: Screen, step: Step, cx: number, cy: number): void {
  const m = step.modifier, dir = m.includes("left") ? -1 : m.includes("right") ? 1 : 0;
  const L = (x0: number, y0: number, x1: number, y1: number) => { s.line(x0, y0, x1, y1, 15); s.line(x0 + 1, y0, x1 + 1, y1, 15); };
  if (step.type === "roundabout" || step.type === "rotary") {
    s.box(cx - 8, cy - 6, 16, 16, { fill: 0, border: 15, radius: 8 });
    L(cx, cy + 18, cx, cy + 10);
    L(cx + dir * 8, cy - 2, cx + dir * 16, cy - 12);
    return;
  }
  if (!dir || m === "uturn") { L(cx, cy + 16, cx, cy - 14); L(cx, cy - 14, cx - 6, cy - 8); L(cx, cy - 14, cx + 6, cy - 8); return; }
  L(cx, cy + 16, cx, cy);
  const ex = cx + dir * 16, ey = cy - (m.includes("slight") ? 12 : 0);
  L(cx, cy, ex, ey);
  L(ex, ey, ex - dir * 6, ey - 6); L(ex, ey, ex - dir * 6, ey + 6);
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
    if (n.then) s.text(`${tr("THEN")} ${tr(say(n.then))}`.toUpperCase(), 150, 146, { font: "small", level: 7 });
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
  if (n.routing) {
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
    s.text("choose on the phone, or ask the assistant", 320, 146, { center: true, font: "small", level: 6 });
    s.hints(["tap", "car / bike / walk"]);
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
  // No page among the glasses' pages: Juno takes you there ("portami a…"), or the phone.
  page: false,
  name: "Navigator",
  // What Juno can do with it ("cosa sai fare?" lists it).
  juno: {
    does: {"en": ["Turn by turn to a place or a saved one (home, work…), by car, bike or on foot"], "it": ["Navigazione passo passo verso un posto o uno salvato (casa, lavoro…), in auto, bici o a piedi"]},
    say: {"en": ["take me home", "walk me to the Duomo"], "it": ["portami a casa", "portami in Duomo a piedi"]},
  },
  start(ui) {
    view = ui;
    lastStep = "";
    headUp = false;
    draw(ui);
    // Redrawn as you move, at most twice a second (the glasses' link is not a video feed).
    let wasActive = navigation.state.active;
    off ??= navigation.on(() => {
      const n = navigation.state;
      // Navigation over (stopped here, on the phone or by the assistant): back to the Dashboard.
      if (wasActive && !n.active) { wasActive = false; view?.open("Dashboard"); return; }
      // A new destination (from the phone's map, a search, the assistant): drawn at once.
      if (n.destination !== lastDest || n.routing !== lastRouting) { lastDest = n.destination; lastRouting = n.routing; lastStep = ""; if (view) { draw(view); return; } }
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
