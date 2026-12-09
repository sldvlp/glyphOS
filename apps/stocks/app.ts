// SPDX-License-Identifier: GPL-3.0-or-later
// Stocks: your watchlist (set in the phone app, Stocks), price and change today.
//   List: tap the next one, double tap its last five days drawn.
//   Chart: tap the next one, double tap back to the list.
// The Dashboard's Stocks widget shows some of these (its panel picks which), the Chart widget one.
import type { App, UI } from "../../runtime/src/api.ts";
import { config } from "../../runtime/src/config.ts";
import { money, pct, quote, shortName, type Quote } from "../../runtime/src/stocks.ts";

const ROWS = 3;
let quotes = new Map<string, Quote | string>(); // a quote, or why there is none
let sel = 0;
let chart = false;
let view: UI | null = null;
let turn: -1 | 0 | 1 = 0; // the next draw is a new page: it slides in (ui.screen)
const page_ = (ui: UI) => { const t = turn; turn = 0; return ui.screen(t); };

const list = () => config().stocks;

let shownKey = "";
async function refresh(): Promise<void> {
  await Promise.all(list().map(async s => {
    try { quotes.set(s, await quote(s)); } catch (e) { if (!quotes.has(s)) quotes.set(s, (e as Error).message); }
  }));
  // Drawn again only when a price changed (a new screen each minute made the list jump).
  const key = list().map(s => { const q = quotes.get(s); return typeof q === "object" ? `${q.price.toFixed(2)}${q.change.toFixed(1)}` : String(q); }).join("|");
  if (view && key !== shownKey) { shownKey = key; draw(view); }
}

function draw(ui: UI, dir = 0): void {
  const syms = list();
  sel = Math.min(sel, Math.max(0, syms.length - 1));
  if (!syms.length) {
    ui.show(ui.screen().header("Stocks", "").text("No stocks yet", 320, 70, { center: true })
      .text("add them in the phone app: Stocks", 320, 104, { center: true, font: "small", level: 7 }));
    return;
  }
  const q = quotes.get(syms[sel]);
  if (chart && q && typeof q !== "string") {
    const s = page_(ui).header(q.name, `${sel + 1} / ${syms.length}`);
    const num = money(q).replace(/[^\d.]/g, "");
    s.text(num, 40, 46, { font: "digits", level: 15 });
    s.text(q.currency === "USD" ? "USD" : q.currency, 48 + ui.measure(num, "digits"), 70, { font: "small", level: 9 });
    s.text(`${pct(q.change)} TODAY`, 600, 52, { font: "small", right: true, level: q.change >= 0 ? 15 : 9 });
    const pts = q.points.slice(-60);
    if (pts.length > 1) {
      const lo = Math.min(...pts), hi = Math.max(...pts);
      const x0 = 40, w = 560, y0 = 100, h = 70;
      const y = (v: number) => Math.round(y0 + h - (hi > lo ? ((v - lo) / (hi - lo)) * h : h / 2));
      s.box(x0, y0 + h + 2, w, 1, { fill: 3 });
      for (let i = 1; i < pts.length; i++) {
        const xa = Math.round(x0 + ((i - 1) / (pts.length - 1)) * w), xb = Math.round(x0 + (i / (pts.length - 1)) * w);
        s.line(xa, y(pts[i - 1]), xb, y(pts[i]), 15);
      }
      s.text("5 DAYS", 600, 72, { font: "small", right: true, level: 5 });
    }
    s.hints(["tap", "next"], ["double", "back"]);
    ui.show(s);
    return;
  }
  const s = page_(ui).header("Stocks", `${sel + 1} / ${syms.length}`);
  const first = Math.max(0, Math.min(sel - 1, syms.length - ROWS));
  s.hints(["tap", "next"], ["double", "chart"]);
  syms.slice(first, first + ROWS).forEach((sym, i) => {
    const k = first + i, y = 48 + i * 40, on = k === sel;
    const v = quotes.get(sym);
    if (on) s.box(30, ui.move(y - 3 + dir * 10, y - 3, 200, { curve: "outCubic" }), 580, 32, { fill: 2, border: 12, radius: 8 });
    s.text(shortName(sym), 44, y, { level: on ? 15 : 9 });
    if (!v) s.text("...", 596, y, { right: true, level: 6 });
    else if (typeof v === "string") s.text("NO DATA", 596, y + 4, { font: "small", right: true, level: 6 });
    else {
      s.text(money(v), 400, y, { right: true, level: on ? 15 : 10 });
      s.text(pct(v.change), 596, y, { right: true, level: v.change >= 0 ? (on ? 15 : 11) : 6 });
    }
  });
  ui.show(s);
}

export default {
  name: "Stocks",
  async start(ui) {
    view = ui;
    chart = false;
    draw(ui);
    await refresh();
    ui.every(60_000, () => void refresh());
  },
  input(gesture, ui) {
    const n = list().length;
    if (!n) return;
    if (gesture === "tap") { sel = (sel + 1) % n; if (chart) turn = 1; draw(ui, chart ? 0 : 1); }
    else if (gesture === "double") { chart = !chart; turn = chart ? 1 : -1; draw(ui); }
  },
  stop() {
    view = null;
  },
} satisfies App;
