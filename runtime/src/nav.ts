// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Turn-by-turn navigation from the phone's GPS: the place found with Photon
 * (OpenStreetMap, no key), the route from the OSRM servers of FOSSGIS
 * (routing.openstreetmap.de: car, bike, foot; no key), the speed limit from
 * OpenStreetMap (Overpass). The Navigator app draws it; the assistant starts it.
 */
import { config } from "./config.ts";
import { platform, type Position } from "./platform.ts";

export type Mode = "car" | "bike" | "foot";
export type LonLat = [number, number];

export interface Step {
  /** "turn", "depart", "arrive", "roundabout", "fork", "merge", "end of road", "continue"... (OSRM) */
  type: string;
  /** "left", "right", "slight left", "sharp right", "straight", "uturn" */
  modifier: string;
  /** The road to take. */
  name: string;
  at: LonLat;
  exit?: number;
  /** Metres and seconds of the step that starts here. */
  distance: number;
  duration: number;
}

export interface NavState {
  active: boolean;
  destination: string;
  mode: Mode;
  /** The next maneuver, and how far it is (m). */
  next: Step | null;
  toNext: number;
  /** After it, if close (a quick second turn). */
  then: Step | null;
  remaining: number;
  /** Seconds. */
  eta: number;
  /** km/h, or null. */
  speed: number | null;
  limit: number | null;
  arrived: boolean;
  error: string;
  position: Position | null;
  routing: boolean;
  /** The whole way (m) and how far along it we are, 0..1. */
  total: number;
  progress: number;
  /** Degrees from north to the next maneuver, and the way we face (null if unknown). */
  bearing: number | null;
  heading: number | null;
}

/** One way to go, of the few the router offers. */
export interface RouteOption {
  line: LonLat[];
  distance: number;
  duration: number;
  /** The main roads: "Viale Monza, Via Padova". */
  via: string;
}

const R = 6371000;
function dist(a: LonLat, b: LonLat): number {
  const [lo1, la1] = a.map(x => (x * Math.PI) / 180), [lo2, la2] = b.map(x => (x * Math.PI) / 180);
  const x = (lo2 - lo1) * Math.cos((la1 + la2) / 2), y = la2 - la1;
  return Math.sqrt(x * x + y * y) * R;
}

/** Distance from p to the segment a-b, and how far along it (0..1). */
function toSegment(p: LonLat, a: LonLat, b: LonLat): { d: number; t: number } {
  const k = Math.cos((p[1] * Math.PI) / 180);
  const ax = a[0] * k, ay = a[1], bx = b[0] * k, by = b[1], px = p[0] * k, py = p[1];
  const dx = bx - ax, dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  const q: LonLat = [(ax + t * dx) / k, ay + t * dy];
  return { d: dist(p, q), t };
}

class Navigation {
  state: NavState = {
    active: false, destination: "", mode: "car", next: null, toNext: 0, then: null, remaining: 0, eta: 0,
    speed: null, limit: null, arrived: false, error: "", position: null, routing: false,
    total: 0, progress: 0, bearing: null, heading: null,
  };
  /** Which of the router's ways (the app's list): the first time it routes. */
  private pick = 0;
  private steps: Step[] = [];
  private line: LonLat[] = [];
  /** Where each step starts on the line, and the distance from the line's start. */
  private stepIndexOnLine: number[] = [];
  private cumulative: number[] = [];
  private stepIdx = 0;
  private target: LonLat | null = null;
  private offSince = 0;
  private lastRoute = 0;
  private lastLimit = 0;
  private stopWatch: (() => void) | null = null;
  private listeners = new Set<() => void>();

  on(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed(): void {
    for (const l of this.listeners) l();
  }

  get available(): boolean {
    return !!platform().watchPosition;
  }

  /** The streets around the route, for the glasses' map (OpenStreetMap, Overpass): lines of [lon, lat]. */
  roads: LonLat[][] = [];

  private roadsAt: LonLat | null = null;
  private roadsFast = false;
  /**
   * The streets around where you are (the glasses' map shows ~650 m ahead at most): every kind of
   * street within ~1 km, loaded again when you have moved 400 m.
   */
  private async loadRoads(at?: LonLat): Promise<void> {
    const c = at ?? (this.state.position ? [this.state.position.longitude, this.state.position.latitude] as LonLat : this.line[0]);
    if (!c) return;
    // Fast (a motorway): the main roads only, further out, since the map shows more.
    const fast = (this.state.speed ?? 0) > 70;
    if (this.roadsAt && dist(this.roadsAt, c) < (fast ? 1200 : 400) && this.roads.length && this.roadsFast === fast) return;
    this.roadsAt = c;
    this.roadsFast = fast;
    const kinds = fast ? "motorway|trunk|primary|secondary|motorway_link|trunk_link" :
      "motorway|trunk|primary|secondary|tertiary|residential|unclassified|living_street|pedestrian|motorway_link|trunk_link|primary_link|secondary_link";
    const q = `[out:json][timeout:12];way[highway~"^(${kinds})$"](around:${fast ? 3500 : 1000},${c[1]},${c[0]});out geom;`;
    try {
      const r = await fetch(`https://overpass-api.de/api/interpreter?data=${encodeURIComponent(q)}`);
      if (!r.ok) { this.roadsAt = null; return; }
      const ways = ((await r.json()) as any).elements as { geometry?: { lat: number; lon: number }[] }[];
      this.roads = ways.filter(x => x.geometry?.length).slice(0, 400).map(x => x.geometry!.map(p => [p.lon, p.lat] as LonLat));
      this.changed();
    } catch { this.roadsAt = null; /* the map without streets */ }
  }

  /** The route on show (for a map): [lon, lat] points; empty when none. */
  get path(): LonLat[] {
    return this.line;
  }

  /** Where we are, for a search nearby (null without a fix yet). */
  get here(): Position | null {
    return this.state.position;
  }

  /** Starts the GPS (the app's map wants to know where we are before going anywhere). */
  locate(): void {
    if (platform().watchPosition) this.watch();
  }

  /**
   * Places near the user whose name sounds like `q`, nearest first: what the assistant reads back
   * when a venue could be one of several ("Azama" in Milan, not Azumada in Okinawa).
   */
  async near(q: string): Promise<{ name: string; detail: string; at: LonLat; km: number }[]> {
    let here: Position | null = null;
    try {
      this.watch();
      here = await this.fix();
    } catch { /* no fix: the search still runs, just unplaced */ }
    const me: LonLat | null = here ? [here.longitude, here.latitude] : null;
    const reach = async (text: string) => (await suggest(text, here).catch(() => [] as Place[]))
      .map(f => ({ name: f.name, detail: f.detail ?? "", at: f.at, km: me ? Math.round(kmApart(f.at, me) * 10) / 10 : -1 }))
      .filter(f => !me || f.km <= FAR_KM)
      .sort((a, b) => a.km - b.km)
      .slice(0, 5);
    // As said; then as it may have been meant. A name heard without its silent letter ("Azama" for
    // "Hazama"), a venue said with its street and town ("Hazama in via Savona a Milano": the maps
    // want "Hazama Milano"), a street said without "via" ("Savona" is a town 130 km away).
    const said = q.replace(/\s+/g, " ").trim();
    const bare = said.replace(/\b(?:il|lo|la|i|gli|le|un|una|locale|ristorante|bar|negozio|the|a|an)\s+/gi, "").trim();
    const parts = bare.split(/\s+(?:in|a|ad|di|su|at|on|en|à|in der|im)\s+/i).map(x => x.trim()).filter(Boolean);
    const tries = [said, bare, parts.join(" "), parts.length > 2 ? `${parts[0]} ${parts[parts.length - 1]}` : "", parts[0],
      /^[aeiou]/i.test(parts[0] ?? "") ? `h${parts[0]}` : "", /^h/i.test(parts[0] ?? "") ? (parts[0] ?? "").slice(1) : "",
      !/\b(via|viale|piazza|corso|largo|vicolo|strada|street|road|rue|calle)\b/i.test(said) && parts.length === 1 ? `via ${said}` : ""];
    const seen = new Set<string>();
    for (const t of tries) {
      const k = t.toLowerCase();
      if (t.length < 2 || seen.has(k)) continue;
      seen.add(k);
      const found = await reach(t);
      if (found.length) return found;
    }
    return [];
  }

  /** Finds `place` (or goes to a place already found: the app's suggestions) and starts. The answer is for the assistant to say. */
  async go(place: string | Place, mode: Mode = "car", pick = 0): Promise<string> {
    this.pick = pick;
    if (!platform().watchPosition) return "Navigation needs the phone's GPS: open the glyphOS app on the phone.";
    // On the glasses meanwhile: "Preparing your route".
    Object.assign(this.state, { routing: true, error: "", destination: typeof place === "string" ? place : place.name, mode });
    this.changed();
    this.watch();
    let here: Position;
    try {
      here = await this.fix();
    } catch {
      Object.assign(this.state, { routing: false, error: "No GPS fix" });
      this.changed();
      return "No GPS fix yet: try again outside, or in a moment.";
    }
    const found = typeof place === "string" ? favourite(place) ?? await geocode(place, here) : place;
    if (!found) {
      Object.assign(this.state, { routing: false, error: "Not found" });
      this.changed();
      // Near the user, not anywhere in the world: say so, so the assistant can ask instead of guessing.
      return `I could not find "${typeof place === "string" ? place : place.name}" anywhere near here. Ask the user where it is (the town, the street), or whether the name was heard right.`;
    }
    this.target = found.at;
    Object.assign(this.state, { active: true, destination: found.name, mode, arrived: false, error: "" });
    await this.route(here);
    this.changed();
    const km = (this.state.remaining / 1000).toFixed(1);
    return `Going to ${found.name}: ${km} km, about ${Math.round(this.state.eta / 60)} min.`;
  }

  stop(): void {
    this.state.active = false;
    this.state.next = null;
    this.stopWatch?.();
    this.stopWatch = null;
    this.changed();
  }

  private watch(): void {
    // For a look or a search: with no route to follow, the GPS goes off again by itself. Left on
    // (it was, from the first time the Navigator's page was opened or a place was looked for) it
    // drains the phone all day.
    if (this.resting) clearTimeout(this.resting);
    this.resting = setTimeout(() => {
      this.resting = null;
      if (this.state.active || this.state.routing) return;
      this.stopWatch?.();
      this.stopWatch = null;
    }, 90_000);
    if (this.stopWatch) return;
    this.stopWatch = platform().watchPosition!(p => this.moved(p));
  }
  private resting: ReturnType<typeof setTimeout> | null = null;

  private fix(): Promise<Position> {
    // Where we were a few minutes ago is good enough to start (the route follows as we move):
    // waiting for a fresh fix took long, and in the background longer still.
    // But a precise one: the phone's first answer is often from the cell towers or Wi-Fi, hundreds of
    // metres (or kilometres) off, and the route would start somewhere else.
    const good = (p: Position | null) => !!p && (p.accuracy == null || p.accuracy <= 80);
    const p0 = this.state.position;
    if (p0 && good(p0) && Date.now() - p0.at < 5 * 60_000) return Promise.resolve(p0);
    return new Promise((resolve, reject) => {
      const started = Date.now();
      const done = (p: Position | null, e?: Error) => { clearInterval(tick); off(); p ? resolve(p) : reject(e); };
      const check = () => {
        const p = this.state.position;
        const fresh = p && p.at >= started - 30_000 ? p : null;
        if (good(fresh)) return done(fresh);
        // 10 s without a precise one: the best there is (the route corrects itself as you move).
        if (Date.now() - started > 10_000 && fresh && (fresh.accuracy ?? 0) < 1500) return done(fresh);
        if (Date.now() - started > 25_000) return done(null, new Error("no GPS fix"));
      };
      const off = this.on(check);
      const tick = setInterval(check, 1000);
    });
  }

  private async route(from: Position): Promise<void> {
    if (!this.target) return;
    this.state.routing = true;
    this.lastRoute = Date.now();
    try {
      const profile = { car: "routed-car/route/v1/driving", bike: "routed-bike/route/v1/bike", foot: "routed-foot/route/v1/foot" }[this.state.mode];
      const url = `https://routing.openstreetmap.de/${profile}/${from.longitude},${from.latitude};${this.target[0]},${this.target[1]}` +
        `?overview=full&geometries=geojson&steps=true${this.pick ? "&alternatives=3" : ""}`;
      const r = await fetch(url);
      if (!r.ok) throw new Error(`routing ${r.status}`);
      const j = (await r.json()) as any;
      const route = j.routes?.[Math.min(this.pick, (j.routes?.length ?? 1) - 1)];
      this.pick = 0; // a new route later (off the way): the best one from there
      if (!route) throw new Error("no route");
      this.line = route.geometry.coordinates;
      this.steps = route.legs[0].steps.map((s: any) => ({
        type: s.maneuver.type, modifier: s.maneuver.modifier ?? "straight", name: s.name || s.ref || "",
        at: s.maneuver.location, exit: s.maneuver.exit, distance: s.distance, duration: s.duration,
      }));
      this.cumulative = [0];
      for (let i = 1; i < this.line.length; i++) this.cumulative.push(this.cumulative[i - 1] + dist(this.line[i - 1], this.line[i]));
      this.stepIndexOnLine = this.steps.map(s => {
        let best = 0, bd = Infinity;
        this.line.forEach((p, i) => { const d = dist(p, s.at); if (d < bd) { bd = d; best = i; } });
        return best;
      });
      this.stepIdx = 1; // step 0 is "depart": the first maneuver to show is the next one
      void this.loadRoads();
      this.state.error = "";
      this.update(from);
    } catch (e) {
      this.state.error = (e as Error).message;
    } finally {
      this.state.routing = false;
    }
  }

  private moved(p: Position): void {
    this.state.position = p;
    this.state.speed = p.speed != null && p.speed >= 0 ? Math.round(p.speed * 3.6) : null;
    if (this.state.active && this.line.length) { this.update(p); void this.loadRoads([p.longitude, p.latitude]); }
    if (this.state.active && this.state.mode === "car" && Date.now() - this.lastLimit > 20_000) {
      this.lastLimit = Date.now();
      speedLimit(p).then(l => { this.state.limit = l; this.changed(); }).catch(() => {});
    }
    this.changed();
  }

  private update(p: Position): void {
    const here: LonLat = [p.longitude, p.latitude];
    // Where on the route: the nearest segment.
    let seg = 0, best = Infinity, along = 0;
    for (let i = 0; i + 1 < this.line.length; i++) {
      const s = toSegment(here, this.line[i], this.line[i + 1]);
      if (s.d < best) { best = s.d; seg = i; along = s.t; }
    }
    const done = this.cumulative[seg] + along * (this.cumulative[seg + 1] - this.cumulative[seg]);
    // Off the route for a while: a new one.
    if (best > (this.state.mode === "foot" ? 35 : 50)) {
      this.offSince ||= Date.now();
      if (Date.now() - this.offSince > 8000 && Date.now() - this.lastRoute > 15_000) {
        this.offSince = 0;
        this.route(p).then(() => this.changed());
      }
    } else {
      this.offSince = 0;
    }
    // The next maneuver: the first one ahead of where we are.
    while (this.stepIdx < this.steps.length - 1 && this.cumulative[this.stepIndexOnLine[this.stepIdx]] < done + 3) this.stepIdx++;
    const next = this.steps[this.stepIdx] ?? null;
    const total = this.cumulative[this.cumulative.length - 1] ?? 0;
    this.state.next = next;
    this.state.toNext = next ? Math.max(0, this.cumulative[this.stepIndexOnLine[this.stepIdx]] - done) : 0;
    const after = this.steps[this.stepIdx + 1];
    this.state.then = after && after.type !== "arrive" && next && next.distance < 150 ? after : null;
    this.state.remaining = Math.max(0, total - done);
    this.state.total = total;
    this.state.progress = total ? Math.min(1, done / total) : 0;
    this.state.heading = p.heading != null && p.heading >= 0 ? p.heading : null;
    this.state.bearing = next ? bearing(here, next.at) : null;
    const totalTime = this.steps.reduce((n, s) => n + s.duration, 0);
    this.state.eta = total ? (totalTime * this.state.remaining) / total : 0;
    if (this.target && dist(here, this.target) < 30) {
      this.state.arrived = true;
      this.state.next = { type: "arrive", modifier: "straight", name: this.state.destination, at: this.target, distance: 0, duration: 0 };
      this.state.toNext = 0;
    }
  }
}

export const navigation = new Navigation();

export interface Place { name: string; detail?: string; at: LonLat }

/** The same place in other words: "home" is "casa" (a favourite named in one language, asked in another). */
const SAME: string[][] = [
  ["casa", "home", "hogar", "maison", "zuhause", "zu hause", "a casa"],
  ["lavoro", "ufficio", "work", "office", "trabajo", "oficina", "travail", "bureau", "arbeit", "büro", "trabalho", "escritório"],
  ["palestra", "gym", "gimnasio", "salle de sport", "fitnessstudio", "academia"],
  ["scuola", "school", "escuela", "école", "schule", "escola"],
];
/** "casa", "work"...: a word for one of the saved places, saved or not. */
export function placeWord(name: string): boolean {
  const n = name.toLowerCase().replace(/^(?:la |il |lo |l'|the |mi[ao] |my )/, "").trim();
  return SAME.some(g => g.includes(n));
}
/** A saved place ("portami a casa", the Navigator's chips): the one named, if there is one. */
export function favourite(name: string): Place | null {
  const n = name.toLowerCase().replace(/^(?:la |il |lo |l'|the |mi[ao] |my )/, "").trim();
  const group = SAME.find(g => g.includes(n));
  const p = (config().places ?? []).find(f => {
    const fn = f.name.toLowerCase().trim();
    return fn === n || (group?.includes(fn) ?? false);
  });
  return p ? { name: p.name, detail: p.detail, at: p.at } : null;
}

/** Kilometres between two points. */
export function kmApart(a: LonLat, b: LonLat): number {
  const R = 6371, rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b[1] - a[1]), dLon = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * How far a hit may be from the user and still be what they meant. A town, a region or a country
 * can be anywhere ("portami a Roma"); a shop, a street or a venue they named cannot — "Azama", a
 * bar in Milan, was answered with a place 11,589 km away, because the search only leans towards
 * where you are, it does not stay there.
 */
const FAR_KM = 120;
const PLACE_KINDS = /^(city|town|village|hamlet|municipality|state|region|county|country|district|locality|suburb)$/i;

/** The words of a name, without accents or little words: for telling "Roma" from "Azumada". */
/** The two names answer to one another: a word of one is a word of the other ("Azama Sushi" is
 *  the "Azama" asked for; "Milano" is not). */
export function sameName(a: string, b: string): boolean {
  // A silent first letter is not heard: "Azama" is "Hazama".
  const x = words(a).map(w => w.replace(/^h/, "")), y = words(b).map(w => w.replace(/^h/, ""));
  return x.length > 0 && y.length > 0 && x.some(w => y.some(v => v === w || (v.length > 4 && w.length > 4 && (v.startsWith(w) || w.startsWith(v)))));
}

function words(t: string): string[] {
  return t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9]+/).filter(w => w.length > 2 && !/^(the|via|viale|corso|piazza|street|road|rue|calle|strasse|de|la|le|il|lo|di|da|del|della|al|alla|a|in|su|per|and|or)$/.test(w));
}

/**
 * A hit far away is only what the user meant when it is called what they said: "Roma" is Rome,
 * 480 km off, but "Azama" (a bar in Milan) is not "Azumada" in Okinawa, 11,589 km off. Near
 * enough, anything goes; far away, the name has to answer to the one asked for.
 */
function nearEnough(hit: { name?: string; at: LonLat; kind?: string }, near: Position | null | undefined, asked: string): boolean {
  if (!near) return true;
  if (kmApart(hit.at, [near.longitude, near.latitude]) <= FAR_KM) return true;
  if (hit.kind && PLACE_KINDS.test(hit.kind)) return true; // a town, a region, a country: anywhere
  const q = words(asked), h = words(hit.name ?? "");
  return q.some(w => h.includes(w)); // its name is one of the words asked for
}

/** Places matching what is typed so far, nearest first (Photon, OpenStreetMap): the app's suggestions. */
export async function suggest(q: string, near?: Position | null, lang = "en"): Promise<Place[]> {
  if (q.trim().length < 2) return [];
  // The phone's own maps first (Apple's: quick, with shops, stations and house numbers).
  const native = platform().searchPlaces;
  if (native) {
    const found = await native(q, near).catch(() => []);
    if (found.length) return found;
  }
  const bias = near ? `&lat=${near.latitude}&lon=${near.longitude}` : "";
  // Photon knows only these (another, "it" say, is refused: no suggestions at all); else local names.
  const l = ["en", "de", "fr"].includes(lang) ? `&lang=${lang}` : "";
  const r = await fetch(`https://photon.komoot.io/api/?limit=6&q=${encodeURIComponent(q)}${bias}${l}`).catch(() => null);
  if (!r || !r.ok) return [];
  return (((await r.json()) as any).features ?? []).map((f: any) => {
    const p = f.properties;
    const street = p.street ? `${p.street}${p.housenumber ? " " + p.housenumber : ""}` : "";
    const name = p.name || street || p.city || q;
    const detail = [p.name ? street : "", p.city && p.city !== name ? p.city : "", p.country].filter(Boolean).join(", ");
    return { name, detail, at: f.geometry.coordinates as LonLat };
  });
}

/** Degrees from north, from a to b. */
export function bearing(a: LonLat, b: LonLat): number {
  const [lo1, la1] = a.map(x => (x * Math.PI) / 180), [lo2, la2] = b.map(x => (x * Math.PI) / 180);
  const y = Math.sin(lo2 - lo1) * Math.cos(la2);
  const x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(lo2 - lo1);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** The ways to go (up to three), best first: each with its line, length, time and main roads. */
export async function routeOptions(from: Position, to: LonLat, mode: Mode): Promise<RouteOption[]> {
  const profile = { car: "routed-car/route/v1/driving", bike: "routed-bike/route/v1/bike", foot: "routed-foot/route/v1/foot" }[mode];
  const r = await fetch(`https://routing.openstreetmap.de/${profile}/${from.longitude},${from.latitude};${to[0]},${to[1]}` +
    "?overview=full&geometries=geojson&alternatives=3&steps=true");
  if (!r.ok) throw new Error(`routing ${r.status}`);
  const routes = ((await r.json()) as any).routes as any[] | undefined;
  if (!routes?.length) throw new Error("no route");
  return routes.slice(0, 3).map(rt => {
    // The roads it spends longest on.
    const by = new Map<string, number>();
    for (const s of rt.legs[0].steps as any[]) if (s.name) by.set(s.name, (by.get(s.name) ?? 0) + s.distance);
    const via = [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([n]) => n).join(", ");
    return { line: rt.geometry.coordinates, distance: rt.distance, duration: rt.duration, via };
  });
}

/** A route to look at before going: its line, length (m) and time (s), for `mode`. */
export async function previewRoute(from: Position, to: LonLat, mode: Mode): Promise<{ line: LonLat[]; distance: number; duration: number }> {
  const profile = { car: "routed-car/route/v1/driving", bike: "routed-bike/route/v1/bike", foot: "routed-foot/route/v1/foot" }[mode];
  const r = await fetch(`https://routing.openstreetmap.de/${profile}/${from.longitude},${from.latitude};${to[0]},${to[1]}?overview=full&geometries=geojson`);
  if (!r.ok) throw new Error(`routing ${r.status}`);
  const route = ((await r.json()) as any).routes?.[0];
  if (!route) throw new Error("no route");
  return { line: route.geometry.coordinates, distance: route.distance, duration: route.duration };
}

/**
 * A place, near where we are (the phone's maps, then Photon/OpenStreetMap). A shop or a venue has
 * to be within reach of the user; a town may be anywhere. Nothing near enough: null, and the
 * assistant says it could not find it there instead of sending them across the world.
 */
export async function geocode(q: string, near?: Position | null): Promise<{ name: string; at: LonLat } | null> {
  const close = (hits: { name: string; at: LonLat; kind?: string }[]) => {
    const ok = hits.filter(h => nearEnough(h, near, q));
    if (!ok.length) return null;
    if (!near) return ok[0];
    // The nearest of them: the one the user meant is the one they could get to.
    const me: LonLat = [near.longitude, near.latitude];
    return ok.slice().sort((a, b) => kmApart(a.at, me) - kmApart(b.at, me))[0];
  };
  const native = platform().searchPlaces;
  if (native) {
    const found = await native(q, near).catch(() => []);
    const hit = close(found.map(h => ({ name: [h.name, h.detail].filter(Boolean).join(", "), at: h.at })));
    if (hit) return { name: hit.name, at: hit.at };
  }
  const bias = near ? `&lat=${near.latitude}&lon=${near.longitude}` : "";
  // No network (a tunnel, a lost connection): not found, rather than an error out of nowhere.
  const r = await fetch(`https://photon.komoot.io/api/?limit=8&q=${encodeURIComponent(q)}${bias}`).catch(() => null);
  if (!r || !r.ok) return null;
  const hits = (((await r.json()) as any).features ?? []).map((f: any) => {
    const p = f.properties;
    const name = [p.name, p.street && p.housenumber ? `${p.street} ${p.housenumber}` : p.street, p.city].filter(Boolean).join(", ");
    return { name: name || q, at: f.geometry.coordinates as LonLat, kind: String(p.type ?? p.osm_value ?? "") };
  });
  const hit = close(hits);
  return hit ? { name: hit.name, at: hit.at } : null;
}

/** The speed limit where we are (OpenStreetMap's maxspeed), or null. */
async function speedLimit(p: Position): Promise<number | null> {
  const q = `[out:json][timeout:5];way(around:20,${p.latitude},${p.longitude})[highway][maxspeed];out tags 1;`;
  const r = await fetch(`https://overpass-api.de/api/interpreter?data=${encodeURIComponent(q)}`);
  if (!r.ok) return null;
  const tag = ((await r.json()) as any).elements?.[0]?.tags?.maxspeed as string | undefined;
  const n = tag ? parseInt(tag, 10) : NaN;
  return Number.isFinite(n) ? n : null;
}
