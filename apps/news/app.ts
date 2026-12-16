// SPDX-License-Identifier: GPL-3.0-or-later
// News: the headlines of your feeds (set in the phone app, News), in your language; the article
// itself to read, translated when you open it. Taps on either bar (a long press is Juno's, or back):
//   Headlines: tap the next (after the last: the next feed), double tap opens the article.
//   Article:   tap the next page (after the last: back), double tap back to the headlines.
// Translating with the model on the phone takes a moment: "Translating" shows meanwhile.
// The Dashboard's News widget shows one of these feeds (its panel picks which); Juno reads them
// out ("le notizie del Post") and adds or removes feeds ("aggiungi il Post alle notizie").
import type { App, UI } from "../../runtime/src/api.ts";
import { takeIntent } from "../../runtime/src/intent.ts";
import { uiLang } from "../../runtime/src/lang.ts";
import { article, headlines, localFeed, needsTranslation, newsFeeds, translateAll, type Feed, type Headline } from "../../runtime/src/news.ts";

const ROWS = 3, WIDTH = 560, MAX = 12, PITCH = 23; // the article: brighter, more space between lines
let feed = 0;
let items: Headline[] = [];
let titles: string[] = []; // the headlines as shown: translated once done (those on show first)
let sel = 0;
let error = "";
let loading = false;
let reading: Headline | null = null;
let readingTitle = "";
let body: string[] = []; // the article's paragraphs (translated as you go)
let pages: string[][] = [];
let page = 0;
let fetching = false; // the article on its way
let translating = 0; // translations under way (the model on the phone is slow: shown)
let view: UI | null = null;
let turn: -1 | 0 | 1 = 0; // the next draw is a new page: it slides in

// The news where you are first (found by itself: the phone's position, its town), then your feeds.
let local: Feed | null = null;
const feeds = (): Feed[] => (local ? [local, ...newsFeeds().filter(f => f.url !== local!.url)] : newsFeeds());
const ago = (d?: Date) => {
  if (!d) return "";
  const m = Math.round((Date.now() - d.getTime()) / 60_000);
  return m < 1 ? "NOW" : m < 60 ? `${m} MIN` : m < 1440 ? `${Math.floor(m / 60)} H` : `${Math.floor(m / 1440)} D`;
};

/** In your language, shown while it is done. */
async function translated(texts: string[]): Promise<string[]> {
  // Already in your language: shown as they are, with no "Translating".
  if (!(await needsTranslation(texts, uiLang()).catch(() => true))) return texts;
  translating++;
  if (view) draw(view);
  try { return await translateAll(texts, uiLang()); } catch { return texts; } finally { translating--; }
}

/** The headlines around the one chosen, in your language (only those: the rest when you get there). */
async function translateNear(): Promise<void> {
  const mine = items;
  const first = Math.max(0, Math.min(sel - 1, items.length - ROWS));
  const want = [...Array(ROWS + 1).keys()].map(i => first + i).filter(k => k < items.length && titles[k] === items[k].title);
  if (!want.length) return;
  const done = await translated(want.map(k => items[k].title));
  if (items !== mine) return;
  want.forEach((k, i) => (titles[k] = done[i]));
  if (view && !reading) draw(view);
}

async function load(ui: UI, k: number, last = false): Promise<void> {
  const all = feeds();
  if (!all.length) { items = []; draw(ui); return; }
  feed = ((k % all.length) + all.length) % all.length;
  loading = true;
  error = "";
  draw(ui);
  try {
    items = (await headlines(all[feed].url)).slice(0, MAX);
    titles = items.map(i => i.title);
  } catch (e) {
    items = [];
    titles = [];
    error = (e as Error).message === "fetch failed" ? "no connection" : (e as Error).message;
  }
  sel = last ? Math.max(0, items.length - 1) : 0;
  loading = false;
  if (view) draw(view);
  void translateNear();
}

/**
 * The article: its title on top (big, on the first page; small after), the text under it in the
 * smaller reading font, five lines a page.
 */
function paginate(ui: UI): void {
  const lines = body.flatMap(p => ui.wrap(p, WIDTH, "read"));
  const top = ui.wrap(readingTitle, WIDTH).slice(0, 2);
  const first = top.length > 1 ? 3 : 4;
  pages = [lines.slice(0, first)];
  for (let i = first; i < lines.length; i += 5) pages.push(lines.slice(i, i + 5));
  page = Math.min(page, pages.length - 1);
}

async function open(ui: UI, k: number): Promise<void> {
  const h = items[k];
  reading = h;
  readingTitle = titles[k] ?? h.title;
  body = [];
  page = 0;
  fetching = !!h.link;
  paginate(ui);
  turn = 1;
  draw(ui);
  // The article itself (its text, not the link), then in your language, a paragraph at a time from
  // the top: what you are reading first.
  let text = h.summary && h.summary !== h.title ? [h.summary] : [];
  if (h.link) {
    try { text = await article(h.link); } catch { /* the feed's summary, then */ }
  }
  if (reading !== h) return;
  fetching = false;
  body = text;
  paginate(ui);
  if (view) draw(view);
  if (readingTitle === h.title) {
    const [t] = await translated([h.title]);
    if (reading !== h) return;
    readingTitle = t;
    paginate(ui);
  }
  for (let i = 0; i < text.length; i++) {
    const [done] = await translated([text[i]]);
    if (reading !== h) return;
    body = body.map((p, j) => (j === i ? done : p));
    paginate(ui);
    if (view) draw(view);
  }
  if (view) draw(view);
}

/** "Translating" and three dots, at the top right, while the model works. */
function busy(ui: UI, s: ReturnType<UI["screen"]>, word: string): void {
  const w = ui.measure(word, "small");
  const x = 600 - w - 40;
  s.text(word, x, 16, { font: "small", level: 9, fixed: true });
  for (let i = 0; i < 3; i++) s.box(x + w + 8 + i * 9, ui.wave(24, 18, 900, { phase: -i * 150 }), 4, 4, { fill: 12, radius: 2 });
}

function draw(ui: UI, dir = 0): void {
  const all = feeds();
  const name = all[feed]?.source ?? "News";
  const s = ui.screen(turn);
  turn = 0;
  if (reading) {
    s.header(name.slice(0, 24), translating || fetching ? " " : pages.length > 1 ? `${page + 1} / ${pages.length}` : ago(reading.date));
    if (fetching) busy(ui, s, "Loading the article");
    else if (translating) busy(ui, s, "Translating");
    let y = 44;
    if (page === 0) {
      // The title, big, on the first page.
      for (const t of ui.wrap(readingTitle, WIDTH).slice(0, 2)) { s.text(t, 40, y, { level: 15 }); y += 28; }
      y += 4;
    } else {
      // After it: the title small, the text under it.
      let t = readingTitle.toUpperCase();
      while (t.length > 3 && ui.measure(`${t}...`, "small") > WIDTH) t = t.slice(0, -1);
      s.text(t === readingTitle.toUpperCase() ? t : `${t.trimEnd()}...`, 40, y, { font: "small", level: 7 });
      y += 22;
    }
    (pages[page] ?? []).forEach((l, i) => s.text(l, 40, y + i * PITCH, { font: "read", level: 15 }));
    s.hints(["tap", page + 1 < pages.length ? "next" : "back"], ["double", "back"]);
    ui.show(s);
    return;
  }
  s.header(name.slice(0, 24), translating ? " " : items.length ? `${sel + 1} / ${items.length}` : "");
  if (translating) busy(ui, s, "Translating");
  if (!all.length) {
    s.text("No feeds yet", 320, 70, { center: true });
    s.text("add them in the phone app: News", 320, 104, { center: true, font: "small", level: 7 });
  } else if (loading) {
    s.text("Loading the headlines", 320, 80, { center: true, level: 12 });
  } else if (!items.length) {
    s.text(`No headlines: ${error || "the feed is empty"}`, 320, 80, { center: true, level: 9 });
    s.hints(["tap", "next feed"]);
  } else {
    const first = Math.max(0, Math.min(sel - 1, items.length - ROWS));
    items.slice(first, first + ROWS).forEach((h, i) => {
      // 46 to a row: the headline, and what follows it small and clear under it (at 23 below,
      // it sat on the headline's own descenders).
      const k = first + i, y = 42 + i * 46, on = k === sel;
      if (on) s.box(30, ui.move(y - 6 + dir * 12, y - 6, 200, { curve: "outCubic" }), 580, 46, { fill: 2, border: 12, radius: 10 });
      const lines = ui.wrap(titles[k] ?? h.title, 440);
      s.text(lines[0], 44, y - 2, { level: on ? 15 : 10 });
      s.text(ago(h.date), 596, y + 2, { font: "small", right: true, level: on ? 11 : 7 });
      // The rest of the headline under it, small (cut with "..." only if it still does not fit).
      const rest = ui.wrap(lines.slice(1).join(" "), 470, "small");
      if (lines[1]) s.text((rest[0] ?? "") + (rest.length > 1 ? "..." : ""), 44, y + 22, { font: "small", level: on ? 12 : 7 });
    });
    s.hints(["tap", "next"], ["double", "open"]);
  }
  ui.show(s);
}

export default {
  name: "News",
  // What Juno can do with it ("cosa sai fare?" lists it).
  juno: {
    does: {"en": ["Your feeds' headlines, as a list; headlines on any topic", "Adds and removes feeds (a paper, an address, a topic)"], "it": ["I titoli dei suoi feed, in elenco; notizie su qualsiasi argomento", "Aggiunge e toglie i feed (un giornale, un indirizzo, un argomento)"]},
    say: {"en": ["read me the news", "news about Formula 1", "add Il Post to the news"], "it": ["leggimi le notizie", "notizie su Formula 1", "aggiungi il Post alle notizie"]},
  },
  async start(ui) {
    view = ui;
    reading = null;
    const want = takeIntent("News")?.feed;
    const k = typeof want === "string" ? feeds().findIndex(f => f.url === want) : -1;
    await load(ui, k >= 0 ? k : feed);
    // Where you are: found meanwhile; when it is, the news of your town comes first.
    void localFeed(uiLang()).then(f => {
      if (!f || local?.url === f.url) return;
      const was = local;
      local = f;
      if (view && !reading && k < 0) void load(view, was ? feed : 0);
    }).catch(() => {});
    ui.every(10 * 60_000, () => { if (!reading) void load(ui, feed); });
  },
  input(gesture, ui) {
    if (gesture === "release") return;
    // The long press is Juno's (the right bar) and back (the left one): taps only.
    if (reading) {
      if (gesture === "tap" && page + 1 < pages.length) { page++; turn = 1; draw(ui); return; }
      // The last page tapped, or a double tap: back to the headlines.
      if (gesture === "tap" || gesture === "double") { reading = null; turn = -1; draw(ui); void translateNear(); }
      return;
    }
    if (gesture === "double" && items[sel]) { void open(ui, sel); return; }
    if (gesture === "tap") {
      if (!items.length || sel + 1 >= items.length) { turn = 1; void load(ui, feed + 1); }
      else { sel++; draw(ui, 1); void translateNear(); }
    }
  },
  stop() {
    view = null;
  },
} satisfies App;
