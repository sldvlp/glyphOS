// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Golden data for GlyphOS: Glyph CFW's own code (expressions, display lists,
 * the reference renderer) run on random programs and scenes. The C core must
 * give the same values and the same pixels.
 *
 *   esbuild golden.ts --bundle --platform=node --outfile=golden.mjs && node golden.mjs out.bin
 */
import { writeFileSync } from "node:fs";
import { CfwGlasses, DisplayList, E, Expr, SCREEN, CURRENT, evaluate, imageResource, track, type Coord, type FirmwareCurve } from "../../glyph/src/cfw/index.js";
import { Bytes } from "../../glyph/src/cfw/wire.js";

const seedArg = Number(process.argv[3] ?? 1);
let seed = seedArg >>> 0;
const rnd = (): number => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const ri = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];

const out = new Bytes();
const TIMES = [0, 5, 11, 37.5, 100, 333.3, 1000, 2500, 9000];
const CURVES: FirmwareCurve[] = ["smoothstep", "inQuad", "outQuad", "inOutQuad", "inCubic", "outCubic", "inOutCubic"];

function f64(b: Bytes, v: number): void {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, v, true);
  for (let i = 0; i < 8; i++) b.u8(view.getUint8(i));
}

// ── expressions ─────────────────────────────────────────────────────────────

function randomExpr(depth = 0): Expr {
  const leaf = depth > 3 || rnd() < 0.3;
  if (leaf) {
    const k = ri(0, 5);
    if (k === 0) return E.i32(ri(-100000, 100000));
    if (k === 1) return E.f32((rnd() - 0.5) * 2000);
    if (k === 2) return E.time(ri(0, 3000));
    if (k === 3) return E.progress(ri(1, 2000), ri(0, 500));
    if (k === 4) return E.fade();
    return E.i32(ri(-5, 5));
  }
  const a = randomExpr(depth + 1);
  const k = ri(0, 11);
  const other = (): Expr | number => (rnd() < 0.5 ? randomExpr(depth + 1) : (a.kind === "i32" ? ri(-50, 50) : (rnd() - 0.5) * 100));
  const same = (b: Expr | number): Expr | number => (b instanceof Expr ? (a.kind === "i32" ? b.toInt() : b.toFloat()) : b);
  try {
    switch (k) {
      case 0: return a.add(same(other()));
      case 1: return a.sub(same(other()));
      case 2: return a.mul(same(other()));
      case 3: return a.div(same(other()));
      case 4: return a.kind === "i32" ? a.mod(same(other()) as Expr | number) : a.min(same(other()));
      case 5: return a.max(same(other()));
      case 6: return a.neg();
      case 7: return a.toFloat().curve(pick(CURVES));
      case 8: return a.toFloat().lerp((rnd() - 0.5) * 600, (rnd() - 0.5) * 600);
      case 9: return a.round();
      case 10: return a.clamp(ri(-100, 0), ri(0, 700));
      default: return rnd() < 0.5 ? a.toInt() : a.toFloat();
    }
  } catch {
    return a;
  }
}

function randomRaw(): Uint8Array {
  const ops = [1, 2, 3, 4, 5, 16, 17, 18, 19, 20, 21, 22, 23, 32, 33, 34, 35, 36, 37, 38, 48, 49, 50, 51, 64, 65, 66, 67, 68, 69, 70, 71, 0, 99, 255];
  const b = new Bytes();
  const n = ri(1, 40);
  for (let i = 0; i < n; i++) {
    const op = pick(ops);
    b.u8(op);
    if (op === 1) { if (rnd() < 0.9) b.extended(ri(-3000000, 3000000)); }
    else if (op === 2) { if (rnd() < 0.9) b.f32((rnd() - 0.5) * 1e6 * (rnd() < 0.1 ? 1e35 : 1)); }
  }
  return b.done();
}

function emitExpr(program: Uint8Array): void {
  out.u8(0x45).u16(program.length).bytes(program).u8(TIMES.length);
  for (const t of TIMES) {
    const fade = 0.5, moving = true;
    const e = evaluate(program, t, fade, moving);
    f64(out, t);
    out.u32(e.value | 0).u8(e.pending ? 1 : 0);
  }
}

let exprCount = 0;
for (let i = 0; i < 4000; i++) { emitExpr(randomExpr().encode()); exprCount++; }
for (let i = 0; i < 4000; i++) { emitExpr(randomRaw()); exprCount++; }
// Motion as Glyph compiles it: a damped spring sampled into straight pieces.
for (let i = 0; i < 200; i++) {
  const from = ri(0, 400), to = ri(0, 400), k = 0.004 + rnd() * 0.01, d = 0.003 + rnd() * 0.006;
  const spring = (ms: number): number => to + (from - to) * Math.exp(-d * ms) * Math.cos(k * ms);
  emitExpr(track(spring, ri(300, 2500)).encode()); exprCount++;
}

// ── scenes ──────────────────────────────────────────────────────────────────

function fnv(levels: Uint8Array): [number, number] {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < levels.length; i++) {
    h1 = Math.imul(h1 ^ levels[i], 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ levels[i] ^ (i & 0xff), 0x01000193) >>> 0;
  }
  return [h1, h2];
}

function coord(lo: number, hi: number): Coord {
  if (rnd() < 0.5) return ri(lo, hi);
  const k = ri(0, 3);
  if (k === 0) return E.progress(ri(50, 1500), ri(0, 300)).curve(pick(CURVES)).lerp(ri(lo, hi), ri(lo, hi)).round();
  if (k === 1) return E.time(ri(100, 2000)).div(ri(1, 9)).add(ri(lo, hi)).min(hi + 50);
  if (k === 2) {
    const a = ri(lo, hi), b = ri(lo, hi), w = 0.002 + rnd() * 0.02;
    return track((ms) => b + (a - b) * Math.exp(-0.004 * ms) * Math.cos(w * ms), ri(200, 1800));
  }
  return E.progress(ri(100, 900)).lerp(ri(lo, hi), ri(lo, hi)).toInt();
}

function pattern(w: number, h: number): number[] {
  const kind = ri(0, 3);
  const a: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (kind === 0) a.push(ri(0, 15));
    else if (kind === 1) a.push((x + y) & 15);
    else if (kind === 2) a.push(((x >> 3) ^ (y >> 3)) & 1 ? 15 : 0);
    else a.push(Math.min(15, Math.floor(Math.hypot(x - w / 2, y - h / 2) / 4)) & 15);
  }
  return a;
}

let sceneCount = 0;
function scene(): void {
  const g = new CfwGlasses();
  const msgs: Uint8Array[] = [];
  const send = (m: Uint8Array): void => { g.apply(m); msgs.push(m); };
  const upload = (id: number, data: Uint8Array): void => {
    const CH = ri(500, 4000);
    for (let off = 0; off < data.length || off === 0; off += CH) {
      const chunk = data.subarray(off, off + CH);
      send(new Bytes().u8(21).u16(1).u16(id).u32(data.length).u16(off).u16(chunk.length).bytes(chunk).done());
      if (off + CH >= data.length) break;
    }
  };

  const images: { id: number; w: number; h: number }[] = [];
  const nimg = ri(0, 4);
  for (let i = 0; i < nimg; i++) {
    const big = rnd() < 0.15;
    const w = big ? ri(256, 330) : ri(1, 200), h = big ? ri(40, 90) : ri(1, 160);
    const id = i + 1;
    upload(id, imageResource(pattern(w, h), w, h));
    images.push({ id, w, h });
  }

  // Something in the screen buffer, drawn by a type-26 message.
  if (rnd() < 0.7) {
    const d = new DisplayList();
    d.clear(ri(0, 6));
    if (images.length) d.image(pick(images).id, ri(-50, 500), ri(-50, 400), { brightness: ri(1, 15) });
    d.roundRect(ri(0, 500), ri(0, 400), ri(10, 140), ri(10, 80), { fill: ri(0, 15), border: ri(0, 15), radius: ri(0, 30) });
    send(new Bytes().u8(26).bytes(d.encode()).done());
  }

  const calls = (d: DisplayList, n: number, allowList: number | null): void => {
    for (let i = 0; i < n; i++) {
      const opts: { clip?: any; depth?: number; into?: number } = {};
      if (rnd() < 0.25) opts.clip = rnd() < 0.5
        ? { x: ri(-20, 600), y: ri(-20, 450), width: ri(0, 400), height: ri(0, 300) }
        : { x: coord(-20, 600), y: coord(-20, 450), width: coord(0, 400), height: coord(0, 300) };
      if (rnd() < 0.15) opts.depth = ri(-20, 20);
      if (rnd() < 0.08 && images.length) opts.into = pick(images).id;
      const k = ri(0, 7);
      try {
        if (k === 0) d.clear(ri(0, 15), opts);
        else if (k === 1) d.fill({ x: coord(-30, 620), y: coord(-30, 470), width: ri(0, 300), height: ri(0, 200) }, ri(0, 15), opts);
        else if (k === 2) d.roundRect(coord(-60, 640), coord(-60, 480), ri(1, 300), ri(1, 200),
          { fill: ri(0, 15), border: rnd() < 0.3 ? undefined : ri(0, 15), radius: ri(0, 80), outside: rnd() < 0.2 ? ri(0, 15) : undefined }, opts);
        else if (k === 3) d.line(coord(-100, 700), coord(-100, 550), coord(-100, 700), coord(-100, 550), ri(0, 15), opts);
        else if (k === 4 && images.length) d.image(pick(images).id, coord(-100, 640), coord(-100, 480), { brightness: ri(0, 15), transparent: rnd() < 0.4, inverse: rnd() < 0.3 }, opts);
        else if (k === 5) {
          const src = rnd() < 0.5 && images.length ? pick(images) : { id: rnd() < 0.5 ? SCREEN : CURRENT, w: 640, h: 480 };
          const w = ri(1, Math.min(src.w, 300)), h = ri(1, Math.min(src.h, 200));
          const sx: Coord = rnd() < 0.7 ? ri(0, src.w - w) : E.progress(ri(100, 900)).lerp(0, src.w - w).toInt();
          const sy: Coord = rnd() < 0.7 ? ri(0, src.h - h) : E.progress(ri(100, 900)).curve("outCubic").lerp(0, src.h - h).toInt();
          d.copy(src.id, sx, sy, w, h, coord(-100, 640), coord(-100, 480), opts);
        } else if (k === 6 && allowList !== null) d.list(allowList, opts);
        else d.line(ri(0, 639), ri(0, 479), ri(0, 639), ri(0, 479), ri(0, 15), opts);
      } catch { /* the builder refused it: skip */ }
    }
  };

  const sub = new DisplayList();
  calls(sub, ri(0, 6), null);
  const SUB_ID = 100;
  upload(SUB_ID, sub.toResource());

  const root = new DisplayList();
  if (rnd() < 0.7) root.copy(SCREEN, 0, 0, 640, 480, 0, 0);
  calls(root, ri(1, 18), rnd() < 0.1 ? 7777 : SUB_ID);
  const ROOT_ID = ri(200, 300);
  upload(ROOT_ID, root.toResource());
  send(new Bytes().u8(27).u16(ROOT_ID).done());
  send(Uint8Array.of(28));

  out.u8(0x53).u16(msgs.length);
  for (const m of msgs) out.u32(m.length).bytes(m);
  out.u8(TIMES.length);
  for (const t of TIMES) {
    const f = g.frame(t);
    const [h1, h2] = fnv(f.levels);
    f64(out, t);
    out.u8(f.moving ? 1 : 0).u8(f.refused ? 1 : 0).u32(h1).u32(h2);
  }
  sceneCount++;
}

for (let i = 0; i < 600; i++) scene();

writeFileSync(process.argv[2] ?? "golden.bin", out.done());
console.log(`golden: ${exprCount} expressions, ${sceneCount} scenes (seed ${seedArg})`);
