// SPDX-License-Identifier: GPL-3.0-or-later
/** The UI an app gets (api.ts): text from glyphOS's own fonts, motion as Glyph CFW expressions. */
import { CfwSession, DisplayList, E } from "@gabrielevierti/glyph/cfw";
import type { Coord, Curve, Font, Screen, TextOptions, UI } from "./api.ts";
import fontJson from "../fonts/inter.json" with { type: "json" };
import { fromBase64 } from "./platform.ts";
import { tr } from "./lang.ts";

interface FontData { height: number; spacing: number; glyphs: Record<string, [number, string]> }
const fonts: Record<string, FontData> = (fontJson as { fonts: Record<string, FontData> }).fonts;
const glyphCache = new Map<string, { width: number; levels: Uint8Array }>();

function glyph(font: string, code: number): { width: number; levels: Uint8Array } | null {
  const key = font + ":" + code;
  let g = glyphCache.get(key);
  if (!g) {
    const entry = fonts[font]?.glyphs[String(code)];
    if (!entry) return null;
    g = { width: entry[0], levels: fromBase64(entry[1]) };
    glyphCache.set(key, g);
  }
  return g;
}

export function measure(text: string, font: Font = "text"): number {
  const f = fonts[font];
  text = ascii(tr(text));
  let w = 0;
  for (const ch of text) {
    const g = glyph(font, ch.codePointAt(0)!) ?? glyph(font, 32);
    w += (g?.width ?? 0) + f.spacing;
  }
  return Math.max(0, w - f.spacing);
}

/** Text as one image (levels 0-15, one per pixel). */
function render(text: string, font: Font): { levels: Uint8Array; width: number; height: number } {
  const f = fonts[font];
  const width = Math.max(1, measure(text, font)), height = f.height;
  const levels = new Uint8Array(width * height);
  let x = 0;
  for (const ch of text) {
    const g = glyph(font, ch.codePointAt(0)!) ?? glyph(font, 32);
    if (!g) continue;
    for (let y = 0; y < height; y++) {
      for (let i = 0; i < g.width; i++) {
        const v = g.levels[y * g.width + i];
        if (v && x + i < width) levels[y * width + x + i] = v;
      }
    }
    x += g.width + f.spacing;
  }
  return { levels, width, height };
}

const curves = new Set(["smoothstep", "inQuad", "outQuad", "inOutQuad", "inCubic", "outCubic", "inOutCubic"]);

/**
 * Text as the glasses' fonts have it: ASCII, Latin-1 (è, à, ñ, ü, ç, ß, « », °) and Cyrillic
 * (А–я, ё, є…); any other accent dropped (ő → o), quotes and dashes made simple; line breaks kept.
 */
export function ascii(text: string): string {
  return text
    .replace(/æ/g, "ae").replace(/Æ/g, "AE").replace(/œ/g, "oe").replace(/Œ/g, "OE")
    .replace(/[‘’´‚]/g, "'").replace(/[“”„]/g, '"')
    .replace(/[–—]/g, "-").replace(/…/g, "...").replace(/\s?€/g, " EUR").replace(/\s*[→⇒➜]\s*/g, " > ").replace(/\s*[←⇐]\s*/g, " < ").replace(/[\u00a0\u202f]/g, " ").replace(/\u00ad/g, "")
    .normalize("NFC")
    .replace(/[^\n\x20-\x7e\u00a1-\u00ff\u0400-\u045f\u0490-\u0491]/gu, c => c.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, ""));
}

/** The text as the bytes the glasses read: UTF-8, as the fonts' lookup takes it (one byte up to
 * U+00FF, two beyond: Cyrillic). With `maxBytes`, cut to that many bytes, at a whole letter and
 * never half a Cyrillic one.
 */
export function utf8(text: string, maxBytes?: number): Uint8Array {
  const b = new TextEncoder().encode(text);
  if (maxBytes === undefined || b.length <= maxBytes) return b;
  let n = maxBytes;
  while (n > 0 && (b[n - 1] & 0xC0) === 0x80) n--; // the cut letter's tail bytes
  if (n > 0 && (b[n - 1] & 0xC0) === 0xC0) n--; // and its first byte
  return b.subarray(0, n);
}

export function wrap(text: string, width: number, font: Font = "text"): string[] {
  const lines: string[] = [];
  for (const para of ascii(tr(text)).split(/\n/)) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (measure(next, font) <= width) { line = next; continue; }
      if (line) lines.push(line);
      line = word;
      while (measure(line, font) > width && line.length > 1) { // a word wider than the line
        let cut = line.length - 1;
        while (cut > 1 && measure(line.slice(0, cut), font) > width) cut--;
        lines.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    lines.push(line);
  }
  return lines;
}

const RISE_MS = 300;
/** Characters stay on the glasses from screen to screen, up to this much of their cache (64 KB). */
const CHAR_BUDGET = 28 * 1024;
const rendered = new Map<string, { levels: Uint8Array; width: number; height: number }>();
/** A character's picture, made once. */
function charImage(font: Font, ch: string) {
  const key = `${font}:${ch}`;
  let r = rendered.get(key);
  if (!r) { r = render(ch, font); rendered.set(key, r); }
  return r;
}
const add = (a: Coord, b: Coord): Coord =>
  typeof a === "number" && typeof b === "number" ? a + b : typeof a === "number" ? (b as any).add(a) : (a as any).add(b);

export function makeUI(session: CfwSession, timers: Set<ReturnType<typeof setInterval>>,
                       notify: (text: string) => void,
                       host: { listen(on: boolean): void; open(app: string): void; apps?(): string[] } = { listen() {}, open() {} }): UI {
  // Images the screen on show uses; the rest are evicted, so the glasses' cache never fills.
  let shown = new Set<string>();
  let goingOut = new Set<string>();
  // The characters the glasses hold, newest use last, and what they take: a page change sends
  // only the letters it has not drawn before (they were evicted and sent again at every page).
  const chars = new Map<string, number>();
  let charBytes = 0;
  let first = true;
  // What the screen on show drew (not its fixed top bar and hints): a page change slides it out.
  type Op = { kind: "text" | "box" | "line"; args: any[] };
  let onShow: Op[] = [];
  const opsOf = new WeakMap<Screen, Op[]>();
  const used = new WeakMap<Screen, Set<string>>();
  const ui: UI = {
    width: 640,
    height: 200,
    session,
    screen(slide: -1 | 0 | 1 = 0): Screen {
      // The glasses' canvas is 640 x 200 with no screen buffer: a list starts from black.
      const list = new DisplayList().clear(0);
      const ops: Op[] = [];
      // A new page (slide 1: the next, -1: the one before), the same in every app, as the app list
      // changes app: the page on show sinks a little and is wiped away from the top; the new one
      // comes down into place behind the same edge. (-1: the other way, from the bottom.) There
      // is no fading a call on the glasses: the edge crossing the page is what reads as one.
      const OUT_MS = 150, IN_MS = 230, IN_AT = 120, DROP = 12;
      let X: (x: Coord) => Coord = x => x;
      // The page going or coming: how far it is from its place, and the window it shows through.
      let turn: { dy: Coord; clip: { x: number; y: Coord; width: number; height: Coord } } | null = null;
      const TY = (y: Coord): Coord => (turn ? add(y, turn.dy) : y);
      const TC = <T,>(own: T | undefined): T | undefined => own ?? (turn ? (turn.clip as unknown as T) : undefined);
      const keys = new Set<string>();
      // The app's first screen rises into place, as the glasses' own pages do when you look up.
      const rise = first ? E.progress(RISE_MS, 0).curve("outCubic" as any).lerp(20, 0).toInt() : null;
      first = false;
      const Y = (y: Coord): Coord => (rise ? add(y, rise) : y);
      const clipOf = (c?: TextOptions["clip"]) => (c ? { ...c, y: Y(c.y) } : undefined);
      const image = (key: string, r: { levels: Uint8Array; width: number; height: number }) => {
        keys.add(key);
        return session.image(key, r.levels, r.width, r.height);
      };
      const scr: Screen = {
        list,
        text(raw: string, x: Coord, y: Coord, o: TextOptions = {}) {
          if (!o.fixed) { ops.push({ kind: "text", args: [raw, x, y, o] }); x = X(x); if (o.clip) o = { ...o, clip: { ...o.clip, x: X(o.clip.x) } }; }
          const font = o.font ?? "text";
          const text = ascii(tr(raw));
          const w = measure(text, font);
          const shift = o.center ? -Math.round(w / 2) : o.right ? -w : 0;
          const at = { y: o.fixed ? y : TY(Y(y)), clip: o.clip ? (o.fixed ? o.clip : clipOf(o.clip)) : o.fixed ? undefined : TC<TextOptions["clip"]>(undefined) };
          const style = { brightness: o.level ?? 15, transparent: true };
          const opts = at.clip ? { clip: at.clip as any } : {};
          // A character at a time: each one goes to the glasses once and is drawn again and again,
          // so new text costs a few bytes of list, not a new image (a timer, a new slide).
          let dx = shift;
          for (const ch of text) {
            if (ch !== " ") list.image(image(`char:${font}:${ch}`, charImage(font, ch)), add(x, dx), at.y, style, opts);
            dx += measure(ch, font) + fonts[font].spacing;
          }
          return scr;
        },
        box(x: Coord, y: Coord, width: number, height: number, style: { fill?: number; border?: number; radius?: number; clip?: TextOptions["clip"] } = {}) {
          ops.push({ kind: "box", args: [x, y, width, height, style] });
          x = X(x);
          if (style.clip) style = { ...style, clip: { ...style.clip, x: X(style.clip.x) } };
          const clip = style.clip ? clipOf(style.clip) : TC<TextOptions["clip"]>(undefined);
          list.roundRect(x, TY(Y(y)), width, height, { fill: style.fill ?? 15, border: style.border, radius: style.radius ?? 0 },
            clip ? { clip: clip as any } : {});
          return scr;
        },
        line(x0: Coord, y0: Coord, x1: Coord, y1: Coord, level = 15) {
          ops.push({ kind: "line", args: [x0, y0, x1, y1, level] });
          x0 = X(x0); x1 = X(x1);
          list.line(x0, TY(Y(y0)), x1, TY(Y(y1)), level, turn ? { clip: turn.clip as any } : {});
          return scr;
        },
        header(title: string, right?: string) {
          // As the glasses' own screens draw it (shell/shell.c): 40 px margins, text at y = 16; it stays put.
          list.roundRect(40, 20, 5, 5, { fill: 15, radius: 2 });
          scr.text(title.toUpperCase(), 54, 16, { font: "small", level: 8, fixed: true });
          const now = new Date();
          const r = right ?? `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
          scr.text(r.toUpperCase(), 600, 16, { font: "small", level: 6, fixed: true, right: true });
          return scr;
        },
        hints(...pairs: [string, string][]) {
          // "TAP  NEXT      DOUBLE  BACK": the gesture brighter than what it does.
          // Every app: the left bar held is home (the right one held is Juno).
          // Every app: the left bar held leaves it (the right one held is Juno).
          if (!pairs.some(([g]) => g === "hold")) pairs = [...pairs, ["hold", "leave"]];
          const parts = pairs.flatMap(([g, what]) => [[g.toUpperCase(), 6, 8], [what.toUpperCase(), 3, 30]] as const);
          const total = parts.reduce((w, [t, , gap]) => w + measure(t, "small") + gap, 0) - 30;
          let x = 320 - Math.round(total / 2);
          for (const [t, level, gap] of parts) {
            scr.text(t, x, 176, { font: "small", level, fixed: true });
            x += measure(t, "small") + gap;
          }
          return scr;
        },
      };
      used.set(scr, keys);
      opsOf.set(scr, ops);
      if (slide && onShow.length) {
        // The page on show, going out; then this one coming in (what is drawn next).
        const out = E.progress(OUT_MS, 0).curve("inCubic" as any);
        const edgeOut = out.lerp(0, 200).toInt(), restOut = out.lerp(200, 0).toInt();
        turn = slide > 0
          ? { dy: out.lerp(0, DROP).toInt(), clip: { x: 0, y: edgeOut, width: 640, height: restOut } }
          : { dy: out.lerp(0, -DROP).toInt(), clip: { x: 0, y: 0, width: 640, height: restOut } };
        for (const op of onShow) (scr as any)[op.kind](...op.args);
        ops.length = 0;
        const inn = E.progress(IN_MS, IN_AT).curve("outCubic" as any);
        const edgeIn = inn.lerp(200, 0).toInt(), restIn = inn.lerp(0, 200).toInt();
        turn = slide > 0
          ? { dy: inn.lerp(-DROP, 0).toInt(), clip: { x: 0, y: 0, width: 640, height: restIn } }
          : { dy: inn.lerp(DROP, 0).toInt(), clip: { x: 0, y: edgeIn, width: 640, height: restIn } };
      }
      return scr;
    },
    show(screen: Screen) {
      session.present(screen.list);
      onShow = opsOf.get(screen) ?? [];
      const now = used.get(screen) ?? new Set<string>();
      for (const key of now) {
        if (!key.startsWith("char:")) continue;
        const size = chars.get(key);
        if (size === undefined) {
          const r = rendered.get(key.slice(5))!;
          const b = 16 + (((r.width + 1) >> 1) * r.height + 15 & -16);
          chars.set(key, b);
          charBytes += b;
        } else { chars.delete(key); chars.set(key, size); } // used again: the newest
      }
      // Forgotten one screen later: the left lens keeps the screen before on show until the right
      // one shows this one (the two start it at the same moment), and it still needs its images.
      // Characters stay, unless they fill the cache: then the ones unused longest go.
      for (const key of goingOut) if (!now.has(key) && !key.startsWith("char:")) session.evict(key);
      if (charBytes > CHAR_BUDGET) {
        for (const [key, b] of chars) {
          if (charBytes <= CHAR_BUDGET * 0.75) break;
          if (now.has(key) || shown.has(key)) continue;
          session.evict(key);
          chars.delete(key);
          charBytes -= b;
        }
      }
      goingOut = new Set([...shown].filter(k => !now.has(k)));
      shown = now;
    },
    move(from: number, to: number, ms: number, o: { delay?: number; curve?: Curve } = {}) {
      let p = E.progress(ms, o.delay ?? 0);
      if (o.curve && o.curve !== "linear" && curves.has(o.curve)) p = p.curve(o.curve as any);
      return p.lerp(from, to).toInt();
    },
    wave(from: number, to: number, period: number, o: { phase?: number; lasting?: number } = {}) {
      const p = Math.max(2, Math.round(period));
      const u = E.time(o.lasting ?? 120_000).add(Math.round(o.phase ?? 0) % p + p).mod(p).toFloat().mul(1 / p);
      return u.min(E.f32(1).sub(u)).mul(2).curve("smoothstep").lerp(from, to).toInt();
    },
    measure,
    wrap,
    every(ms: number, fn: () => void) {
      timers.add(setInterval(() => {
        try { fn(); } catch (e) { console.error(e); }
      }, ms));
    },
    notify,
    listen: on => host.listen(on),
    open: app => host.open(app),
    apps: () => host.apps?.() ?? [],
  };
  return ui;
}
