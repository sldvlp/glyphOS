// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Juno's answers drawn, not only said: an ordered list, a table, bars, a line, rings with their
 * values. The same thing on the lenses (`drawVisual`, in the Juno app) and on the phone
 * (`visualHtml`, in Juno's page and its memory). A skill gives one with its answer; a model's
 * numbered lines or Markdown table become one (`fromText`).
 */
import type { Screen, UI } from "./api.ts";

export type Visual =
  | { kind: "list"; title?: string; items: string[] }
  | { kind: "table"; title?: string; columns: string[]; rows: string[][] }
  | { kind: "bars"; title?: string; unit?: string; items: { label: string; value: number }[] }
  | { kind: "line"; title?: string; unit?: string; points: number[]; from?: string; to?: string }
  | { kind: "rings"; title?: string; items: { label: string; value: number; max: number; unit?: string }[] };

// ── from a model's text ──────────────────────────────────────────────────────

/**
 * "Ecco i tre: 1. Alfa 2. Beta…", lines with "1." or "-", a Markdown table: the list or the table
 * taken out of the text, the words around it kept.
 */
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
  // Lines that are items: "1. …", "1) …", "- …", "• …" (two at least).
  const item = /^\s*(?:\d{1,2}[.)]|[-*•])\s+(.+)$/;
  const idx = lines.map((l, i) => (item.test(l) ? i : -1)).filter(i => i >= 0);
  if (idx.length >= 2) {
    const items = idx.map(i => item.exec(lines[i])![1].replace(/\*\*/g, "").trim());
    const text = lines.filter((_, i) => !idx.includes(i)).join("\n").trim();
    return { text, visual: { kind: "list", items } };
  }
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
  }
}

const fmt = (n: number) => (Math.abs(n) >= 1000 ? n.toFixed(0) : Math.abs(n) >= 100 ? n.toFixed(1) : String(Math.round(n * 100) / 100));

// ── on the lenses ────────────────────────────────────────────────────────────

/**
 * How many rows a page holds, so that nothing reaches the hints at the bottom (y 176): one less
 * when a title takes the top.
 */
const perPage = (v: Visual): number => (v.kind === "list" ? 3 : v.kind === "table" ? 4 : 5) - (v.title && v.kind !== "list" ? 1 : 0);

/** How many pages it takes on the lenses (a long list, a long table). */
export function visualPages(v: Visual, ui: UI): number {
  if (v.kind === "list") return Math.max(1, Math.ceil(listLines(v, ui).length / perPage(v)));
  if (v.kind === "table") return Math.max(1, Math.ceil(v.rows.length / perPage(v)));
  if (v.kind === "bars") return Math.max(1, Math.ceil(v.items.length / perPage(v)));
  return 1;
}

function listLines(v: Extract<Visual, { kind: "list" }>, ui: UI): { n: string; text: string }[] {
  const out: { n: string; text: string }[] = [];
  v.items.forEach((it, i) => ui.wrap(it, 520).forEach((l, k) => out.push({ n: k ? "" : `${i + 1}`, text: l })));
  return out;
}

/** Drawn between y = top and 168, across the lens; page `p` of it. */
export function drawVisual(s: Screen, ui: UI, v: Visual, p: number, top = 62): void {
  let y = top;
  if (v.title) { s.text(v.title.toUpperCase(), 40, y - 18, { font: "small", level: 8 }); }
  if (v.kind === "list") {
    listLines(v, ui).slice(p * perPage(v), (p + 1) * perPage(v)).forEach((l, i) => {
      if (l.n) s.text(l.n, 52, y + i * 27, { right: true, level: 8 });
      s.text(l.text, 64, y + i * 27, { level: 15 });
    });
  } else if (v.kind === "table") {
    const rows = v.rows.slice(p * perPage(v), (p + 1) * perPage(v));
    const cols = v.columns.length;
    // Each column as wide as its widest cell (small font), the rest shared.
    const w = v.columns.map((c, k) => Math.max(ui.measure(c.toUpperCase(), "small"), ...rows.map(r => ui.measure(r[k] ?? "", "small"))));
    const total = w.reduce((a, b) => a + b, 0);
    const gap = cols > 1 ? Math.max(12, Math.floor((560 - total) / (cols - 1))) : 0;
    let x = 40;
    const xs = w.map(cw => { const at = x; x += cw + gap; return at; });
    v.columns.forEach((c, k) => s.text(c.toUpperCase(), xs[k], y - 2, { font: "small", level: 7 }));
    s.box(40, y + 15, 560, 1, { fill: 3 });
    rows.forEach((r, i) => r.forEach((c, k) => { if (k < cols) s.text(c, xs[k], y + 21 + i * 20, { font: "small", level: k ? 12 : 15 }); }));
  } else if (v.kind === "bars") {
    const items = v.items.slice(p * perPage(v), (p + 1) * perPage(v));
    const max = Math.max(...v.items.map(x => Math.abs(x.value)), 1e-9);
    const lw = Math.min(170, Math.max(...items.map(x => ui.measure(x.label, "small"))) + 12);
    items.forEach((it, i) => {
      const yy = y + i * 21;
      s.text(it.label, 40, yy, { font: "small", level: 10 });
      const len = Math.max(2, Math.round((Math.abs(it.value) / max) * (430 - lw)));
      s.box(40 + lw, yy + 3, 430 - lw, 9, { fill: 2, radius: 4 });
      s.box(40 + lw, yy + 3, len, 9, { fill: it.value < 0 ? 8 : 15, radius: 4 });
      s.text(`${fmt(it.value)}${v.unit ?? ""}`, 600, yy, { font: "small", right: true, level: 13 });
    });
  } else if (v.kind === "line") {
    const pts = v.points.filter(n => Number.isFinite(n));
    if (pts.length > 1) {
      const lo = Math.min(...pts), hi = Math.max(...pts);
      const x0 = 40, w = 500, y0 = y + 2, h = 90;
      const yy = (n: number) => Math.round(y0 + h - (hi > lo ? ((n - lo) / (hi - lo)) * h : h / 2));
      s.box(x0, y0 + h + 2, w, 1, { fill: 3 });
      const step = Math.max(1, Math.ceil(pts.length / 60));
      const pick = pts.filter((_, i) => i % step === 0 || i === pts.length - 1);
      for (let i = 1; i < pick.length; i++) {
        s.line(Math.round(x0 + ((i - 1) / (pick.length - 1)) * w), yy(pick[i - 1]), Math.round(x0 + (i / (pick.length - 1)) * w), yy(pick[i]), 15);
      }
      s.text(`${fmt(hi)}${v.unit ?? ""}`, 600, y0 - 4, { font: "small", right: true, level: 9 });
      s.text(`${fmt(lo)}${v.unit ?? ""}`, 600, y0 + h - 12, { font: "small", right: true, level: 9 });
      if (v.from) s.text(v.from.toUpperCase(), 40, y0 + h + 6, { font: "small", level: 6 });
      if (v.to) s.text(v.to.toUpperCase(), 540, y0 + h + 6, { font: "small", right: true, level: 6 });
    }
  } else if (v.kind === "rings") {
    const items = v.items.slice(0, 4);
    const r = 30, cy = y + 34;
    const span = 560 / items.length;
    items.forEach((it, i) => {
      const cx = Math.round(40 + span * i + span / 2);
      ring(s, cx, cy, r, 1, 3);
      ring(s, cx, cy, r, Math.max(0, Math.min(1, it.value / (it.max || 1))), 15);
      ring(s, cx, cy, r - 1, Math.max(0, Math.min(1, it.value / (it.max || 1))), 15);
      s.text(`${fmt(it.value)}${it.unit ?? ""}`, cx, cy - 9, { font: "small", center: true, level: 15 });
      s.text(it.label.toUpperCase(), cx, cy + r + 8, { font: "small", center: true, level: 8 });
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
    case "rings":
      return `<div class="vis">${title}<div class="rings">${v.items.map(x => {
        const part = Math.max(0, Math.min(1, x.value / (x.max || 1))), c = 2 * Math.PI * 26;
        return `<figure><svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="26" class="track"/><circle cx="32" cy="32" r="26" class="arc" stroke-dasharray="${(c * part).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 32 32)"/><text x="32" y="36" text-anchor="middle">${fmt(x.value)}${esc(x.unit ?? "")}</text></svg><figcaption>${esc(x.label)}</figcaption></figure>`;
      }).join("")}</div></div>`;
  }
}
