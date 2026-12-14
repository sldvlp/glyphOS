// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Juno's answers drawn, not only said: an ordered list, a table, bars, a line, rings with their
 * values. The same thing on the lenses (`drawVisual`, in the Juno app) and on the phone
 * (`visualHtml`, in Juno's page and its memory). A skill gives one with its answer; a model's
 * numbered lines or Markdown table become one (`fromText`).
 */
import type { Screen, UI } from "./api.ts";
import { tr, uiLang } from "./lang.ts";

export type Visual =
  | { kind: "list"; title?: string; items: string[] }
  | { kind: "table"; title?: string; columns: string[]; rows: string[][] }
  | { kind: "bars"; title?: string; unit?: string; items: { label: string; value: number }[] }
  | { kind: "line"; title?: string; unit?: string; points: number[]; from?: string; to?: string }
  | { kind: "rings"; title?: string; items: { label: string; value: number; max: number; unit?: string }[] }
  /** A recipe: the ingredients on the right, the steps on the left. */
  | { kind: "recipe"; title?: string; ingredients: string[]; steps: string[]; note?: string }
  /** Facts side by side: a label, its value ("Min 4°", "Vento 12 km/h", "Prezzo 182 $"). */
  | { kind: "facts"; title?: string; items: { label: string; value: string }[] };

/**
 * A drawing as it should be shown: a recipe with only one side to it (a shopping list is
 * ingredients and no steps) is a list, not two columns with an empty one.
 */
export function tidy(v: Visual): Visual {
  if (v.kind === "recipe") {
    const ing = v.ingredients.filter(x => x.trim());
    const steps = v.steps.filter(x => x.trim());
    if (!steps.length) return { kind: "list", title: v.title, items: ing };
    if (!ing.length) return { kind: "list", title: v.title, items: steps };
    return { ...v, ingredients: ing, steps };
  }
  return v;
}

/**
 * Drawn on a card of its own, over the whole lens (the Juno card): anything but a short list,
 * which the panel's lines show well.
 */
export function needsCard(v: Visual | null | undefined): boolean {
  if (!v) return false;
  if (v.kind !== "list") return true;
  return v.items.length > 3 || v.items.some(x => x.length > 60);
}

// ── from a model's text ──────────────────────────────────────────────────────

/**
 * "Ecco i tre: 1. Alfa 2. Beta…", lines with "1." or "-", a Markdown table: the list or the table
 * taken out of the text, the words around it kept.
 */
/** A recipe's two headings, in the app's six languages (what a model writes above each part). */
const ING = /^\s*(?:\*\*|##)?\s*(ingredienti|ingredients|ingredientes|ingr[ée]dients|zutaten)\s*:?\s*(?:\*\*)?\s*$/i;
const STEPS = /^\s*(?:\*\*|##)?\s*(preparazione|procedimento|passaggi|istruzioni|preparation|steps|method|instructions|preparaci[óo]n|pasos|pr[ée]paration|[ée]tapes|zubereitung|schritte|prepara[çc][ãa]o|passos)\s*:?\s*(?:\*\*)?\s*$/i;
const BULLET = /^\s*(?:\d{1,2}[.)]|[-*•])\s+(.+)$/;
const clean = (t: string) => t.replace(/\*\*/g, "").trim();

/**
 * A recipe written out: "Ingredienti:" then its things, "Preparazione:" then its steps. Drawn as a
 * recipe (the steps on one side, the ingredients on the other), whatever language it is in.
 */
function recipeFrom(lines: string[]): { text: string; visual: Visual } | null {
  const i = lines.findIndex(l => ING.test(l));
  const k = lines.findIndex(l => STEPS.test(l));
  if (i < 0 || k < 0) return null;
  const part = (from: number, to: number) => lines.slice(from + 1, to < 0 ? lines.length : to).map(l => {
    const m = BULLET.exec(l);
    return clean(m ? m[1] : l);
  }).filter(Boolean);
  const first = Math.min(i, k);
  const ingredients = part(i, i < k ? k : -1);
  const steps = part(k, k < i ? i : -1);
  if (!ingredients.length || !steps.length) return null;
  return { text: lines.slice(0, first).map(clean).filter(Boolean).join(" "), visual: { kind: "recipe", ingredients, steps } };
}

/** Lines that are all "Label: value" (three or more): drawn as values with their labels. */
function factsFrom(lines: string[]): { text: string; visual: Visual } | null {
  const items: { label: string; value: string }[] = [];
  const rest: string[] = [];
  for (const l of lines) {
    const m = /^\s*(?:[-*•]\s+)?(?:\*\*)?([^:]{2,24}?)(?:\*\*)?\s*:\s*(\S.{0,28})$/.exec(l);
    if (m && !/^https?$/i.test(m[1])) items.push({ label: clean(m[1]), value: clean(m[2]) });
    else if (l.trim()) rest.push(clean(l));
  }
  if (items.length < 3 || items.length < lines.filter(l => l.trim()).length - 2) return null;
  return { text: rest.join(" "), visual: { kind: "facts", items } };
}

export function fromText(raw: string): { text: string; visual?: Visual } {
  const lines = raw.replace(/\r/g, "").split("\n");
  // A Markdown table: | a | b | rows, a |---| line under the head.
  const t = lines.findIndex((l, i) => /^\s*\|.*\|\s*$/.test(l) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? ""));
  if (t >= 0) {
    const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim().replace(/\*\*/g, ""));
    const columns = cells(lines[t]);
    const rows: string[][] = [];
    let k = t + 2;
    for (; k < lines.length && /^\s*\|.*\|\s*$/.test(lines[k]); k++) rows.push(cells(lines[k]));
    if (rows.length) {
      const text = [...lines.slice(0, t), ...lines.slice(k)].join("\n").trim();
      return { text, visual: { kind: "table", columns, rows } };
    }
  }
  const recipe = recipeFrom(lines);
  if (recipe) return recipe;
  // Lines that are items: "1. …", "1) …", "- …", "• …" (two at least).
  const item = BULLET;
  const idx = lines.map((l, i) => (item.test(l) ? i : -1)).filter(i => i >= 0);
  if (idx.length >= 2) {
    const items = idx.map(i => item.exec(lines[i])![1].replace(/\*\*/g, "").trim());
    const text = lines.filter((_, i) => !idx.includes(i)).join("\n").trim();
    return { text, visual: { kind: "list", items } };
  }
  // Lines that are all "Label: value" (the weather, a price list): their values, with their labels.
  const facts = factsFrom(lines);
  if (facts) return facts;
  // On one line: "1. Alfa 2. Beta 3. Gamma".
  const inline = /(?:^|\s)1[.)]\s+.+?\s2[.)]\s+/.exec(raw);
  if (inline) {
    const start = raw.indexOf(inline[0].trimStart());
    const parts = raw.slice(start).split(/\s*\b\d{1,2}[.)]\s+/).map(p => p.trim()).filter(Boolean);
    if (parts.length >= 2) return { text: raw.slice(0, start).trim(), visual: { kind: "list", items: parts } };
  }
  return { text: raw };
}

/** A visual as plain lines (for the panel, for speech, for search). */
export function visualText(v: Visual): string {
  switch (v.kind) {
    case "list": return v.items.map((x, i) => `${i + 1}. ${x}`).join("\n");
    case "table": return [v.columns.join(" | "), ...v.rows.map(r => r.join(" | "))].join("\n");
    case "bars": return v.items.map(x => `${x.label}: ${fmt(x.value)}${v.unit ?? ""}`).join("\n");
    case "line": return v.points.length ? `${v.title ?? ""} ${fmt(v.points[0])} → ${fmt(v.points[v.points.length - 1])}${v.unit ?? ""}`.trim() : "";
    case "rings": return v.items.map(x => `${x.label}: ${fmt(x.value)}${x.unit ?? ""}`).join("\n");
    case "recipe": return [...v.ingredients.map(x => `- ${x}`), ...v.steps.map((x, i) => `${i + 1}. ${x}`), v.note ?? ""].filter(Boolean).join("\n");
    case "facts": return v.items.map(x => `${x.label}: ${x.value}`).join("\n");
  }
}

/** A number as the user writes it: whole when it is, a decimal comma but in English. */
const fmt = (n: number) => {
  const t = Number.isInteger(n) || Math.abs(n) >= 1000 ? String(Math.round(n)) : Math.abs(n) >= 100 ? n.toFixed(1) : String(Math.round(n * 100) / 100);
  return uiLang() === "en" ? t : t.replace(".", ",");
};

// ── on the lenses ────────────────────────────────────────────────────────────

/** Rows of `h` px, `step` apart, from `first` px under `top`, before `bottom`. */
const fit = (top: number, bottom: number, first: number, step: number, h: number) =>
  Math.max(1, Math.floor((bottom - top - first - h) / step) + 1);
const LIST_W = 520, STEP_W = 300, ING_X = 380, ING_W = 220;
type Of<K extends Visual["kind"]> = Extract<Visual, { kind: K }>;

/** How many a page holds, between `top` and `bottom`. */
function perPage(v: Visual, top: number, bottom: number): number {
  switch (v.kind) {
    case "list": return fit(top, bottom, 0, 27, 26);
    case "table": return fit(top, bottom, 24, 22, 19);
    case "bars": return fit(top, bottom, 0, 22, 19);
    case "recipe": return fit(top, bottom, 20, 20, 19);
    case "facts": return bottom - top >= 104 ? 6 : 3;
    case "rings": return 4;
    case "line": return 1;
  }
}

/** How many of it a page holds between `top` and `bottom` (the panel keeps this while it shrinks). */
export function pageSize(v: Visual, top: number, bottom: number): number {
  return perPage(v, top, bottom);
}

/** How many pages it takes on the lenses, drawn between `top` and `bottom`. */
export function visualPages(v: Visual, ui: UI, top = 46, bottom = 190, per = perPage(v, top, bottom)): number {
  const n = per;
  switch (v.kind) {
    case "list": return Math.max(1, paginate(listLines(v, ui), n).length);
    case "table": return Math.max(1, Math.ceil(v.rows.length / n));
    case "bars": case "facts": case "rings": return Math.max(1, Math.ceil(v.items.length / n));
    case "recipe": return Math.max(1, paginate(recipeSteps(v, ui), n).length, paginate(ingredientLines(v, ui), n).length);
    case "line": return 1;
  }
}

/**
 * Lines in pages of `n`: a group (an item, a step, an ingredient: its first line and those after it)
 * kept whole on one page when it fits there, not cut across two.
 */
function paginate<T extends { first: boolean }>(lines: T[], n: number): T[][] {
  const pages: T[][] = [[]];
  for (let i = 0; i < lines.length;) {
    let j = i + 1;
    while (j < lines.length && !lines[j].first) j++;
    let page = pages[pages.length - 1];
    if (page.length && page.length + (j - i) > n) pages.push(page = []);
    for (const l of lines.slice(i, j)) {
      if (page.length >= n) pages.push(page = []);
      page.push(l);
    }
    i = j;
  }
  return pages[0].length ? pages : [];
}

function listLines(v: Of<"list">, ui: UI): { n: string; text: string; first: boolean }[] {
  const out: { n: string; text: string; first: boolean }[] = [];
  v.items.forEach((it, i) => ui.wrap(it, LIST_W).forEach((l, k) => out.push({ n: k ? "" : `${i + 1}`, text: l, first: !k })));
  return out;
}

function recipeSteps(v: Of<"recipe">, ui: UI): { n: string; text: string; first: boolean }[] {
  const out: { n: string; text: string; first: boolean }[] = [];
  v.steps.forEach((st, i) => ui.wrap(st, STEP_W - 22, "read").forEach((l, k) => out.push({ n: k ? "" : `${i + 1}`, text: l, first: !k })));
  return out;
}

function ingredientLines(v: Of<"recipe">, ui: UI): { first: boolean; text: string }[] {
  const out: { first: boolean; text: string }[] = [];
  v.ingredients.forEach(x => ui.wrap(x, ING_W - 14, "read").forEach((l, k) => out.push({ first: !k, text: l })));
  return out;
}

/** `text` cut to `width` px, with "..." when it did not fit. */
function clip(ui: UI, text: string, width: number, font: "read" | "small" | "text" = "read"): string {
  if (ui.measure(text, font) <= width) return text;
  let t = text;
  while (t.length > 1 && ui.measure(`${t}...`, font) > width) t = t.slice(0, -1);
  return `${t.trimEnd()}...`;
}

/**
 * Drawn from y = `top` down to the hints, across the lens; page `p` of it. The title is the
 * card's (its header), not drawn here.
 */
export function drawVisual(s: Screen, ui: UI, v: Visual, p: number, top = 46, bottom = 190, per = perPage(v, top, bottom)): void {
  const y = top, n = per;
  if (v.kind === "list") {
    (paginate(listLines(v, ui), n)[p] ?? []).forEach((l, i) => {
      if (l.n) s.text(l.n, 52, y + i * 27, { right: true, level: 8 });
      s.text(l.text, 64, y + i * 27, { level: 15 });
    });
  } else if (v.kind === "table") {
    const rows = v.rows.slice(p * n, (p + 1) * n);
    // Six columns at most on a lens (the phone shows them all).
    const cols = Math.max(1, Math.min(6, v.columns.length));
    // Each column as wide as its widest cell (of all the pages: they do not move from one to the
    // next); too wide together, the widest give way, and a cell too long ends in "...".
    const want = v.columns.slice(0, cols).map((c, k) => Math.max(ui.measure(c.toUpperCase(), "small"), ...v.rows.map(r => ui.measure(r[k] ?? "", "read"))));
    const gap = 18, room = 592 - gap * (cols - 1);
    const w = [...want];
    while (w.reduce((a, b) => a + b, 0) > room) {
      const k = w.indexOf(Math.max(...w));
      const others = w.reduce((a, b) => a + b, 0) - w[k];
      w[k] = Math.max(60, room - others, Math.floor(w[k] * 0.9));
      if (w.every(x => x <= 60)) break;
    }
    const spare = Math.max(0, room - w.reduce((a, b) => a + b, 0));
    const g = cols > 1 ? gap + Math.floor(spare / (cols - 1)) : 0;
    let x = 24;
    const xs = w.map(cw => { const at = x; x += cw + g; return at; });
    v.columns.forEach((c, k) => { if (k < cols) s.text(clip(ui, c.toUpperCase(), w[k], "small"), xs[k], y, { font: "small", level: 7 }); });
    s.box(24, y + 19, 592, 1, { fill: 4 });
    rows.forEach((r, i) => r.forEach((c, k) => {
      if (k < cols) s.text(clip(ui, c, w[k]), xs[k], y + 24 + i * 22, { font: "read", level: k ? 12 : 15 });
    }));
  } else if (v.kind === "bars") {
    const items = v.items.slice(p * n, (p + 1) * n);
    const max = Math.max(...v.items.map(x => Math.abs(x.value)), 1e-9);
    // The unit after its number: a sign close ("42%", "9°"), a word after a space ("6200 steps").
    const unit = v.unit ? (/^[%°'"]/.test(v.unit) ? v.unit : ` ${v.unit}`) : "";
    const said = (n: number) => `${fmt(n)}${unit}`;
    const vw = Math.max(...v.items.map(x => ui.measure(said(x.value), "read"))) + 14;
    const lw = Math.min(180, Math.max(...v.items.map(x => ui.measure(x.label, "read"))));
    // Label, a gap, the bar, a gap, the value: nothing over anything.
    const bx = 40 + lw + 12, bw = 616 - vw - bx;
    items.forEach((it, i) => {
      const yy = y + i * 22;
      s.text(clip(ui, it.label, lw), 40, yy, { font: "read", level: 11 });
      const len = Math.max(2, Math.round((Math.abs(it.value) / max) * bw));
      s.box(bx, yy + 6, bw, 8, { fill: 2, radius: 4 });
      s.box(bx, yy + 6, len, 8, { fill: it.value < 0 ? 7 : 15, radius: 4 });
      s.text(said(it.value), 616, yy, { font: "read", right: true, level: 14 });
    });
  } else if (v.kind === "line") {
    const pts = v.points.filter(n => Number.isFinite(n));
    if (pts.length > 1) {
      const lo = Math.min(...pts), hi = Math.max(...pts);
      const x0 = 24, w = 502, y0 = y + 4, h = Math.max(40, bottom - 22 - y0);
      const yy = (n: number) => Math.round(y0 + h - (hi > lo ? ((n - lo) / (hi - lo)) * h : h / 2));
      s.box(x0, y0 + h + 2, w, 1, { fill: 3 });
      // Guide lines, dim: the top and the middle.
      s.box(x0, y0, w, 1, { fill: 1 });
      s.box(x0, y0 + Math.round(h / 2), w, 1, { fill: 1 });
      const step = Math.max(1, Math.ceil(pts.length / 80));
      const pick = pts.filter((_, i) => i % step === 0 || i === pts.length - 1);
      const px = (i: number) => Math.round(x0 + (i / (pick.length - 1)) * w);
      for (let i = 1; i < pick.length; i++) s.line(px(i - 1), yy(pick[i - 1]), px(i), yy(pick[i]), 15);
      // The last point, a dot, with its value.
      const last = pick[pick.length - 1];
      s.box(px(pick.length - 1) - 3, yy(last) - 3, 7, 7, { fill: 15, radius: 3 });
      s.text(`${fmt(hi)}${v.unit ?? ""}`, 616, y0 - 6, { font: "small", right: true, level: 8 });
      s.text(`${fmt(lo)}${v.unit ?? ""}`, 616, y0 + h - 12, { font: "small", right: true, level: 8 });
      s.text(`${fmt(last)}${v.unit ?? ""}`, 616, Math.min(y0 + h - 34, Math.max(y0 + 12, yy(last) - 9)), { font: "read", right: true, level: 15 });
      if (v.from) s.text(v.from.toUpperCase(), 40, y0 + h + 6, { font: "small", level: 6 });
      if (v.to) s.text(v.to.toUpperCase(), 510, y0 + h + 6, { font: "small", right: true, level: 6 });
    }
  } else if (v.kind === "recipe") {
    // The steps on the left, numbered; the ingredients on the right, a line between.
    const steps = paginate(recipeSteps(v, ui), n)[p] ?? [];
    const ing = paginate(ingredientLines(v, ui), n)[p] ?? [];
    if (steps.length) s.text("STEPS", 40, y, { font: "small", level: 7 });
    steps.forEach((l, i) => {
      if (l.n) s.text(l.n, 54, y + 20 + i * 20, { font: "read", right: true, level: 8 });
      s.text(l.text, 62, y + 20 + i * 20, { font: "read", level: 14 });
    });
    s.box(ING_X - 14, y + 2, 1, Math.max(8, bottom - y - 2), { fill: 3 });
    if (ing.length) s.text("INGREDIENTS", ING_X, y, { font: "small", level: 7 });
    ing.forEach((l, i) => {
      if (l.first) s.box(ING_X, y + 28 + i * 20, 4, 4, { fill: 10, radius: 2 });
      s.text(l.text, ING_X + 12, y + 20 + i * 20, { font: "read", level: 13 });
    });
  } else if (v.kind === "facts") {
    // Three a row, two rows: the label small and dim, the value large. Four of them go two and
    // two, not three and one: the forecast's fourth fact sat alone under a row of empty space.
    const shown = v.items.slice(p * n, (p + 1) * n);
    const across = shown.length === 4 ? 2 : 3;
    const span = Math.floor(592 / across);
    shown.forEach((f, i) => {
      const x = 24 + (i % across) * span, yy = y + Math.floor(i / across) * 58;
      s.text(clip(ui, f.label.toUpperCase(), span - 14, "small"), x, yy, { font: "small", level: 7 });
      s.text(clip(ui, f.value, span - 10, "text"), x, yy + 18, { level: 15 });
    });
  } else if (v.kind === "rings") {
    const items = v.items.slice(p * n, (p + 1) * n);
    const r = 32, cy = y + 40;
    const span = 592 / items.length;
    items.forEach((it, i) => {
      const cx = Math.round(24 + span * i + span / 2);
      const part = Math.max(0, Math.min(1, it.value / (it.max || 1)));
      ring(s, cx, cy, r, 1, 3);
      ring(s, cx, cy, r, part, 15);
      ring(s, cx, cy, r - 1, part, 15);
      s.text(`${fmt(it.value)}${it.unit ?? ""}`, cx, cy - 9, { font: "small", center: true, level: 15 });
      s.text(clip(ui, it.label.toUpperCase(), span - 8, "small"), cx, cy + r + 8, { font: "small", center: true, level: 8 });
    });
  }
}

/** An arc of a ring, from the top, clockwise: `part` of it (0-1), as short lines. */
function ring(s: Screen, cx: number, cy: number, r: number, part: number, level: number): void {
  const n = Math.max(1, Math.round(48 * part));
  for (let i = 0; i < n; i++) {
    const a0 = -Math.PI / 2 + (i / 48) * Math.PI * 2, a1 = -Math.PI / 2 + ((i + 1) / 48) * Math.PI * 2;
    s.line(Math.round(cx + r * Math.cos(a0)), Math.round(cy + r * Math.sin(a0)), Math.round(cx + r * Math.cos(a1)), Math.round(cy + r * Math.sin(a1)), level);
  }
}

// ── on the phone ─────────────────────────────────────────────────────────────

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The same, as HTML for the phone (its colours from the page's CSS: .vis). */
export function visualHtml(v: Visual): string {
  const title = v.title ? `<div class="vis-title">${esc(v.title)}</div>` : "";
  switch (v.kind) {
    case "list":
      return `<div class="vis">${title}<ol>${v.items.map(x => `<li>${esc(x)}</li>`).join("")}</ol></div>`;
    case "table":
      return `<div class="vis">${title}<table><thead><tr>${v.columns.map(c => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${
        v.rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    case "bars": {
      const max = Math.max(...v.items.map(x => Math.abs(x.value)), 1e-9);
      return `<div class="vis">${title}${v.items.map(x => `<div class="bar"><span>${esc(x.label)}</span><i style="width:${Math.max(2, (Math.abs(x.value) / max) * 100).toFixed(1)}%"${x.value < 0 ? ' class="neg"' : ""}></i><b>${fmt(x.value)}${esc(v.unit ?? "")}</b></div>`).join("")}</div>`;
    }
    case "line": {
      const pts = v.points.filter(n => Number.isFinite(n));
      if (pts.length < 2) return "";
      const lo = Math.min(...pts), hi = Math.max(...pts);
      const path = pts.map((n, i) => `${((i / (pts.length - 1)) * 300).toFixed(1)},${(80 - (hi > lo ? ((n - lo) / (hi - lo)) * 76 : 38) - 2).toFixed(1)}`).join(" ");
      return `<div class="vis">${title}<svg viewBox="0 0 300 80" preserveAspectRatio="none"><polyline points="${path}" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke"/></svg><div class="vis-range"><span>${esc(v.from ?? "")}</span><span>${fmt(lo)}–${fmt(hi)}${esc(v.unit ?? "")}</span><span>${esc(v.to ?? "")}</span></div></div>`;
    }
    case "recipe":
      // Its two headings in the user's language, as the lenses draw them.
      return `<div class="vis recipe">${title}<div class="cols"><div><b>${esc(tr("Ingredients"))}</b><ul>${v.ingredients.map(x => `<li>${esc(x)}</li>`).join("")}</ul></div>` +
        `<div><b>${esc(tr("Steps"))}</b><ol>${v.steps.map(x => `<li>${esc(x)}</li>`).join("")}</ol></div></div>${v.note ? `<p>${esc(v.note)}</p>` : ""}</div>`;
    case "facts":
      return `<div class="vis facts">${title}<dl>${v.items.map(f => `<div><dt>${esc(f.label)}</dt><dd>${esc(f.value)}</dd></div>`).join("")}</dl></div>`;
    case "rings":
      return `<div class="vis">${title}<div class="rings">${v.items.map(x => {
        const part = Math.max(0, Math.min(1, x.value / (x.max || 1))), c = 2 * Math.PI * 26;
        return `<figure><svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="26" class="track"/><circle cx="32" cy="32" r="26" class="arc" stroke-dasharray="${(c * part).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 32 32)"/><text x="32" y="36" text-anchor="middle">${fmt(x.value)}${esc(x.unit ?? "")}</text></svg><figcaption>${esc(x.label)}</figcaption></figure>`;
      }).join("")}</div></div>`;
  }
}
