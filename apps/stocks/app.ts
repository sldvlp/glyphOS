// SPDX-License-Identifier: GPL-3.0-or-later
// Stocks: your watchlist (set in the phone app, Stocks, or by Juno: "aggiungi Apple alla borsa").
//   Tap: the next stock. Double tap: its next page: the list, its last five days drawn, the company.
// The Dashboard's Stocks widget shows some of these (its panel picks which), the Chart widget one.
// Quick: the last prices are drawn at once (the Dashboard fetched them), then kept fresh; a screen is
// drawn again only when what it shows changed.
import type { App, UI } from "../../runtime/src/api.ts";
import { config } from "../../runtime/src/config.ts";
import { uiLang } from "../../runtime/src/lang.ts";
import { about, type About } from "../../runtime/src/company.ts";
import { amount, lastQuote, money, pct, price, quote, shortName, type Quote } from "../../runtime/src/stocks.ts";
import { takeIntent } from "../../runtime/src/intent.ts";

const ROWS = 3;
type View = "list" | "chart" | "info";
const quotes = new Map<string, Quote | string>(); // a quote, or why there is none
const abouts = new Map<string, About | "loading" | "none">();
let sel = 0;
let page: View = "list";
let view: UI | null = null;
let turn: -1 | 0 | 1 = 0; // the next draw is a new page: it slides in (ui.screen)
const page_ = (ui: UI) => { const t = turn; turn = 0; return ui.screen(t); };

const list = () => config().stocks;
const NEXT: Record<View, View> = { list: "chart", chart: "info", info: "list" };
const HINT: Record<View, string> = { list: "chart", chart: "company", info: "list" };

let shownKey = "";
/** What the screen on show depends on: drawn again only when it changed. */
function keyOf(): string {
  const syms = list();
  const q = quotes.get(syms[sel]);
  const one = (s: string) => { const v = quotes.get(s); return typeof v === "object" ? `${price(v.price)}${v.change.toFixed(1)}` : String(v); };
  if (page === "list") return `${page}${sel}|${syms.map(one).join("|")}`;
  const a = abouts.get(syms[sel]);
  return `${page}${sel}|${one(syms[sel])}|${typeof q === "object" ? q.points.length : 0}|${typeof a === "object" ? a.summary?.length ?? 0 : a}`;
}

async function refresh(): Promise<void> {
  await Promise.all(list().map(async s => {
    try { quotes.set(s, await quote(s)); } catch (e) { if (!quotes.has(s)) quotes.set(s, (e as Error).message); }
  }));
  redraw();
}

function redraw(): void {
  if (view && keyOf() !== shownKey) draw(view);
}

/** The company's page needs who it is: fetched once, when first shown. */
function wantAbout(sym: string): void {
  if (abouts.has(sym)) return;
  abouts.set(sym, "loading");
  const q = quotes.get(sym);
  about(sym, uiLang(), typeof q === "object" ? q.longName : undefined)
    .then(a => { abouts.set(sym, a); redraw(); })
    .catch(() => { abouts.set(sym, "none"); redraw(); });
}

function draw(ui: UI, dir = 0): void {
  const syms = list();
  sel = Math.min(sel, Math.max(0, syms.length - 1));
  shownKey = keyOf();
  if (!syms.length) {
    ui.show(ui.screen().header("Stocks", "").text("No stocks yet", 320, 70, { center: true })
      .text("add them in the phone app, or ask Juno", 320, 104, { center: true, font: "small", level: 7 }));
    return;
  }
  const sym = syms[sel];
  const q = quotes.get(sym);
  if (page !== "list" && q && typeof q !== "string") {
    const s = page_(ui).header(shortName(sym), `${sel + 1} / ${syms.length}`);
    if (page === "chart") chart(s, ui, q);
    else info(s, ui, q, sym);
    s.hints(["tap", "next"], ["double", HINT[page]]);
    ui.show(s);
    return;
  }
  if (page !== "list") page = "list"; // no prices yet for it: the list
  const s = page_(ui).header("Stocks", `${sel + 1} / ${syms.length}`);
  const first = Math.max(0, Math.min(sel - 1, syms.length - ROWS));
  s.hints(["tap", "next"], ["double", HINT.list]);
  syms.slice(first, first + ROWS).forEach((sym, i) => {
    const k = first + i, y = 48 + i * 40, on = k === sel;
    const v = quotes.get(sym);
    if (on) s.box(30, dir ? ui.move(y - 3 + dir * 10, y - 3, 140, { curve: "outCubic" }) : y - 3, 580, 32, { fill: 2, border: 12, radius: 8 });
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

/**
 * Its price, big, top left; the last five days drawn small under it; on the right the day's change,
 * its range today and over 52 weeks, the volume (in its currency, said once).
 */
function chart(s: ReturnType<UI["screen"]>, ui: UI, q: Quote): void {
  const num = money(q).replace(/[^\d.,]/g, "");
  s.text(num, 40, 42, { font: "digits", level: 15 });
  s.text(q.currency, 48 + ui.measure(num, "digits"), 66, { font: "small", level: 9 });
  // The chart: at most 48 points (the same shape, a third of the list), under the price.
  const all = q.points;
  const step = Math.max(1, Math.ceil(all.length / 48));
  const pts = all.filter((_, i) => i % step === 0 || i === all.length - 1);
  const x0 = 40, w = 330, y0 = 98, h = 56;
  if (pts.length > 1) {
    const lo = Math.min(...pts), hi = Math.max(...pts);
    const y = (v: number) => Math.round(y0 + h - (hi > lo ? ((v - lo) / (hi - lo)) * h : h / 2));
    s.box(x0, y0 + h + 2, w, 1, { fill: 3 });
    for (let i = 1; i < pts.length; i++) {
      const xa = Math.round(x0 + ((i - 1) / (pts.length - 1)) * w), xb = Math.round(x0 + (i / (pts.length - 1)) * w);
      s.line(xa, y(pts[i - 1]), xb, y(pts[i]), 15);
    }
    s.text("5 DAYS", x0, y0 + h + 5, { font: "small", level: 5 });
    s.text(`${price(lo)} - ${price(hi)}`, x0 + w, y0 + h + 5, { font: "small", right: true, level: 5 });
  }
  // On the right: what it did, labelled.
  const rows: [string, string, number][] = [["TODAY", pct(q.change), q.change >= 0 ? 15 : 10]];
  if (q.dayLow != null && q.dayHigh != null) rows.push(["DAY RANGE", `${price(q.dayLow)} - ${price(q.dayHigh)}`, 12]);
  if (q.yearLow != null && q.yearHigh != null) rows.push(["52 WEEKS", `${price(q.yearLow)} - ${price(q.yearHigh)}`, 12]);
  if (q.volume) rows.push(["VOLUME", amount(q.volume), 12]);
  rows.forEach(([label, value, level], i) => {
    // The label, and its value on the line under it: side by side, a long one ("313.38 - 317.26")
    // ran into a long label ("MIN-MAX OGGI").
    // 34 to a row: the value (the reading font, some 16 high) under its label and clear of the
    // next one. At 31, with the value 12 under, "MIN-MAX OGGI" sat on the figures above it.
    const y = 36 + i * 34;
    s.text(label, 404, y, { font: "small", level: 6 });
    s.text(value, 404, y + 14, { font: "read", level }); // under its label, from the same edge: one column
  });
}

/** Who the company is: its sector and exchange, and what Wikipedia says, in the small font. */
function info(s: ReturnType<UI["screen"]>, ui: UI, q: Quote, sym: string): void {
  wantAbout(sym);
  const a = abouts.get(sym);
  const name = (typeof a === "object" ? a.name : q.longName) ?? q.name;
  const where = [typeof a === "object" ? a.industry ?? a.sector : undefined, q.exchange].filter(Boolean).join("  ·  ");
  s.text(name, 40, 38, { level: 15 });
  if (where) s.text(where.toUpperCase(), 40, 66, { font: "small", level: 6 });
  if (a === "loading" || a === undefined) s.text("...", 40, 92, { level: 6 });
  else if (typeof a === "object" && a.summary) {
    ui.wrap(a.summary, 560, "read").slice(0, 4).forEach((l, i) => s.text(l, 40, 88 + i * 20, { font: "read", level: 12 }));
  }
}

export default {
  name: "Stocks",
  // What Juno can do with it ("cosa sai fare?" lists it).
  juno: {
    does: {"en": ["Your watchlist as a table; a company's price, ranges and chart, and who it is", "Adds and removes stocks"], "it": ["I suoi titoli in tabella; prezzo, andamento, grafico e chi è un'azienda", "Aggiunge e toglie titoli"]},
    say: {"en": ["how are my stocks doing", "how much is Nvidia worth", "add Apple to stocks"], "it": ["come va la borsa", "quanto vale Nvidia", "aggiungi Apple alla borsa"]},
    // "Come va la borsa?", "i miei titoli": the watchlist as a table (price, today).
    async handle(question, lang) {
      const q = question.toLowerCase();
      if (!/\b(come (va|sta andando|vanno|stanno andando) (la borsa|il mercato|i (miei )?titoli|le (mie )?azioni|il (mio )?portafoglio)|(i miei|miei) titoli|il mio portafoglio|la mia watchlist|how (are|is) (my )?(stocks|portfolio|watchlist|the market)|my (stocks|portfolio|watchlist))\b/.test(q)) return null;
      const syms = list();
      const it = lang === "it";
      if (!syms.length) return { answer: it ? "Non segue ancora nessun titolo: dica «aggiungi Apple alla borsa»." : "You follow no stocks yet: say \"add Apple to stocks\"." };
      const got = await Promise.all(syms.map(s => quote(s).catch(() => null)));
      const rows = syms.map((s, i) => { const v = got[i]; return [shortName(s), v ? money(v) : "—", v ? pct(v.change) : "—"]; });
      const up = got.filter(v => v && v.change >= 0).length;
      return {
        answer: it ? `${up} su ${syms.length} in rialzo oggi.` : `${up} of ${syms.length} up today.`,
        visual: { kind: "table", columns: it ? ["Titolo", "Prezzo", "Oggi"] : ["Stock", "Price", "Today"], rows },
        tags: ["borsa"],
      };
    },
  },
  async start(ui) {
    view = ui;
    page = "list";
    // Juno: "mostrami Apple" opens it on that stock, on its company page.
    const want = takeIntent("Stocks");
    if (typeof want?.symbol === "string") {
      const k = list().indexOf(want.symbol);
      if (k >= 0) { sel = k; page = want.view === "chart" ? "chart" : "info"; }
    }
    // The prices already fetched (the Dashboard's widget, the last time): on show at once.
    await Promise.all(list().map(async s => { if (!quotes.has(s)) { const q = await lastQuote(s); if (q) quotes.set(s, q); } }));
    draw(ui);
    void refresh();
    ui.every(60_000, () => void refresh());
  },
  input(gesture, ui) {
    const n = list().length;
    if (!n) return;
    if (gesture === "tap") {
      sel = (sel + 1) % n;
      if (page !== "list") turn = 1;
      draw(ui, page === "list" ? 1 : 0);
    } else if (gesture === "double") {
      page = NEXT[page];
      turn = page === "list" ? -1 : 1;
      draw(ui);
    }
  },
  stop() {
    view = null;
  },
} satisfies App;
