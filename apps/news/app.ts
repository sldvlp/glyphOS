// SPDX-License-Identifier: GPL-3.0-or-later
// News: the headlines of your feeds (set in the phone app, News), one feed after the other.
//   List: tap the next headline (after the last, the next feed), double tap reads it.
//   Reading: tap the next page (after the last, the next headline), double tap back to the list.
// The Dashboard's News widget shows one of these feeds (its panel picks which); the assistant
// reads them out ("le notizie del Post").
import type { App, UI } from "../../runtime/src/api.ts";
import { takeIntent } from "../../runtime/src/intent.ts";
import { headlines, newsFeeds, type Feed, type Headline } from "../../runtime/src/news.ts";

const ROWS = 3, LINES = 4, WIDTH = 560, MAX = 10;
let feed = 0;
let items: Headline[] = [];
let sel = 0;
let error = "";
let loading = false;
let reading: Headline | null = null;
let pages: string[][] = [];
let page = 0;
let view: UI | null = null;

const feeds = (): Feed[] => newsFeeds();
const ago = (d?: Date) => {
  if (!d) return "";
  const m = Math.round((Date.now() - d.getTime()) / 60_000);
  return m < 1 ? "NOW" : m < 60 ? `${m} MIN` : m < 1440 ? `${Math.floor(m / 60)} H` : `${Math.floor(m / 1440)} D`;
};

async function load(ui: UI, k: number): Promise<void> {
  const all = feeds();
  if (!all.length) { items = []; draw(ui); return; }
  feed = ((k % all.length) + all.length) % all.length;
  loading = true;
  error = "";
  sel = 0;
  draw(ui);
  try {
    items = (await headlines(all[feed].url)).slice(0, MAX);
  } catch (e) {
    items = [];
    error = (e as Error).message === "fetch failed" ? "no connection" : (e as Error).message;
  }
  loading = false;
  if (view) draw(view, 1);
}

function open(ui: UI, h: Headline): void {
  reading = h;
  const title = ui.wrap(h.title, WIDTH);
  const body = h.summary && h.summary !== h.title ? ui.wrap(h.summary, WIDTH) : [];
  const lines = [...title.map(t => `\u0001${t}`), ...body];
  pages = [];
  for (let i = 0; i < lines.length; i += LINES) pages.push(lines.slice(i, i + LINES));
  page = 0;
}

function draw(ui: UI, dir = 0): void {
  const all = feeds();
  const name = all[feed]?.source ?? "News";
  if (reading) {
    const s = ui.screen().header(name.slice(0, 24), pages.length > 1 ? `${page + 1} / ${pages.length}` : ago(reading.date));
    pages[page].forEach((l, i) => {
      const title = l.startsWith("\u0001");
      s.text(title ? l.slice(1) : l, dir ? ui.move(40 + dir * 36, 40, 300, { delay: i * 40, curve: "outCubic" }) : 40, 48 + i * 30, { level: title ? 15 : 11 });
    });
    ui.show(s);
    return;
  }
  const s = ui.screen().header(name.slice(0, 24), all.length > 1 ? `FEED ${feed + 1} / ${all.length}` : items.length ? `${sel + 1} / ${items.length}` : "");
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
      const k = first + i, y = 42 + i * 47, on = k === sel;
      if (on) s.box(30, ui.move(y - 2 + dir * 12, y - 2, 200, { curve: "outCubic" }), 580, 44, { fill: 2, border: 12, radius: 10 });
      const lines = ui.wrap(h.title, 440);
      s.text(lines[0] + (lines.length > 1 ? "..." : ""), 44, y + 1, { level: on ? 15 : 8 });
      s.text(ago(h.date), 596, y + 4, { font: "small", right: true, level: on ? 9 : 5 });
      if (lines[1]) s.text(ui.wrap(lines.slice(1).join(" "), 470, "small")[0] ?? "", 44, y + 24, { font: "small", level: on ? 9 : 5 });
    });
  }
  ui.show(s);
}

export default {
  name: "News",
  async start(ui) {
    view = ui;
    reading = null;
    const want = takeIntent("News")?.feed;
    const k = typeof want === "string" ? feeds().findIndex(f => f.url === want) : -1;
    await load(ui, k >= 0 ? k : feed);
    ui.every(10 * 60_000, () => { if (!reading) void load(ui, feed); });
  },
  input(gesture, ui) {
    if (reading) {
      if (gesture === "double") { reading = null; draw(ui); return; }
      if (page + 1 < pages.length) { page++; draw(ui, 1); return; }
      reading = null;
      if (sel + 1 < items.length) sel++;
      draw(ui, 1);
      return;
    }
    if (gesture === "tap") {
      if (!items.length || sel + 1 >= items.length) void load(ui, feed + 1);
      else { sel++; draw(ui, 1); }
    } else if (gesture === "double" && items[sel]) {
      open(ui, items[sel]);
      draw(ui);
    }
  },
  stop() {
    view = null;
  },
} satisfies App;
