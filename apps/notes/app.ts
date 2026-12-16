// SPDX-License-Identifier: GPL-3.0-or-later
// Notes: a list of your notes (title, tags), and each one to read a page at a time.
//   List: tap the next one, double tap opens it.
//   Reading: tap the next page (after the last, back to the list), double tap back to the list.
// Written in the phone app (Notes) or on a computer (~/Documents/glyphOS/notes.md); the assistant
// finds them, reads them, writes and deletes them ("open my note about the trip").
import type { App, UI } from "../../runtime/src/api.ts";
import { takeIntent } from "../../runtime/src/intent.ts";
import { loadNotes, noteNamed, saveNotes, type Note } from "../../runtime/src/notes.ts";
import { platform } from "../../runtime/src/platform.ts";

const LINES = 4, WIDTH = 560, ROWS = 3;
let notes: Note[] = [];
let sel = 0;
let reading: Note | null = null;
let pages: string[][] = [];
let page = 0;
let view: UI | null = null;
let turn: -1 | 0 | 1 = 0; // the next draw is a new page: it slides in (ui.screen)
const page_ = (ui: UI) => { const t = turn; turn = 0; return ui.screen(t); };

function paginate(ui: UI, n: Note): string[][] {
  const lines = n.body.split(/\n/)
    .map(l => l.replace(/^\s*[-*–—•]\s+/, "- ").replace(/\*\*|__|`/g, ""))
    .flatMap(l => (l.trim() ? ui.wrap(l, WIDTH) : []));
  const out: string[][] = [];
  for (let i = 0; i < lines.length; i += LINES) out.push(lines.slice(i, i + LINES));
  return out.length ? out : [["(empty)"]];
}

function open(ui: UI, n: Note): void {
  reading = n;
  pages = paginate(ui, n);
  page = 0;
  item = 0;
}

// A note with "- " lines is a list to tick off (the shopping, what to pack): tap the next item,
// double tap ticks it or unticks it. The ticks are kept in the note itself ("- [x] milk"), so
// the phone and Juno see them too.
// Any dash or bullet (the iPhone's keyboard turns "- " into "– "), or none: in a note that is a
// list, every line is an item (a shopping list written one thing per line).
const ITEM = /^(\s*(?:[-*–—•]\s+)?)(\[( |x|X)\]\s+)?(.*)$/;
const MARKED = /^\s*[-*–—•]\s+/;
type Item = { line: number; text: string; done: boolean };
let item = 0;
const items = (n: Note): Item[] => !n.body.split("\n").some(l => MARKED.test(l)) && !n.tags.includes("list") ? [] : n.body.split("\n").flatMap((l, line) => {
  const m = ITEM.exec(l);
  return m && m[4].trim() ? [{ line, text: m[4].trim(), done: /x/i.test(m[3] ?? "") }] : [];
});

function drawList(ui: UI, n: Note, its: Item[], dir: number): void {
  const left = its.filter(i => !i.done).length;
  const s = page_(ui).header(n.title.slice(0, 26), left ? `${left} LEFT` : "ALL DONE");
  const first = Math.max(0, Math.min(item - 1, its.length - 4));
  its.slice(first, first + 4).forEach((it, i) => {
    const k = first + i, y = 44 + i * 31, on = k === item;
    if (on) s.box(30, dir ? ui.move(y - 3 + dir * 10, y - 3, 140, { curve: "outCubic" }) : y - 3, 580, 31, { fill: 2, border: 12, radius: 8 });
    s.box(44, y + 6, 14, 14, { fill: it.done ? 13 : 0, border: it.done ? 13 : on ? 15 : 8, radius: 4 });
    s.text(it.text.slice(0, 40), 70, y, { level: it.done ? 5 : on ? 15 : 11 });
  });
  s.hints(["tap", "next"], ["double", its[item]?.done ? "not done" : "done"]);
  ui.show(s);
}

function draw(ui: UI, dir = 0): void {
  if (reading && items(reading).length) { drawList(ui, reading, items(reading), dir); return; }
  if (reading) {
    const s = page_(ui).header(reading.title.slice(0, 30), pages.length > 1 ? `${page + 1} / ${pages.length}` : reading.tags.map(t => `#${t}`).join(" ").slice(0, 24));
    pages[page].forEach((line, i) => {
      const x = dir ? ui.move(40 + dir * 36, 40, 300, { delay: i * 40, curve: "outCubic" }) : 40;
      s.text(line, x, 48 + i * 30, { level: line.startsWith("- ") ? 12 : 15 });
    });
    const w = Math.round(((page + 1) / pages.length) * 560);
    s.box(40, 172, 560, 2, { fill: 2, radius: 1 });
    s.box(40, 172, w, 2, { fill: 10, radius: 1 });
    ui.show(s);
    return;
  }
  const s = page_(ui).header("Notes", notes.length ? `${sel + 1} / ${notes.length}` : "");
  if (!notes.length) {
    s.text("No notes yet", 320, 70, { center: true });
    s.text(platform().kind === "mobile" ? "write them in the app, or ask the assistant" : "~/Documents/glyphOS/notes.md", 320, 104, { center: true, font: "small", level: 7 });
    ui.show(s);
    return;
  }
  // A window of three around the one chosen; the chosen one in a box.
  const first = Math.max(0, Math.min(sel - 1, notes.length - ROWS));
  notes.slice(first, first + ROWS).forEach((n, i) => {
    const k = first + i, y = 42 + i * 47, on = k === sel;
    if (on) s.box(30, ui.move(y - 2 + dir * 12, y - 2, 200, { curve: "outCubic" }), 580, 44, { fill: 2, border: 12, radius: 10 });
    s.text(n.title.slice(0, 30), 44, y, { level: on ? 15 : 8 });
    const sub = n.tags.length ? n.tags.map(t => `#${t}`).join(" ") : n.body.split("\n").find(l => l.trim())?.trim() ?? "";
    s.text(sub.slice(0, 60), 44, y + 24, { font: "small", level: on ? 9 : 5 });
  });
  if (notes.length <= 2) s.hints(["tap", "next"], ["double", "open"]);
  ui.show(s);
}

let unwatch: (() => void) | null = null;
let pending: ReturnType<typeof setTimeout> | null = null;

export default {
  name: "Notes",
  // What Juno can do with it ("cosa sai fare?" lists it).
  juno: {
    does: {"en": ["Writes and reads your notes; a note with a list in it is ticked off item by item"], "it": ["Scrive e legge le sue note; una nota con una lista si spunta voce per voce"]},
    say: {"en": ["take a note that…", "read me my note about shopping"], "it": ["prendi nota che…", "leggimi la nota sulla spesa"]},
  },
  async start(ui) {
    view = ui;
    notes = await loadNotes();
    reading = null;
    sel = Math.min(sel, Math.max(0, notes.length - 1));
    // Opened by the assistant on one: that one, to read.
    const want = takeIntent("Notes")?.note;
    if (typeof want === "string") {
      const n = noteNamed(notes, want);
      if (n) { sel = notes.indexOf(n); open(ui, n); }
    }
    draw(ui);
    // Changed (the phone, the assistant): as it now reads.
    unwatch ??= platform().watchText("notes", () => {
      if (pending) clearTimeout(pending);
      pending = setTimeout(async () => {
        notes = await loadNotes();
        if (!view) return;
        if (reading) {
          const again = notes.find(n => n.title === reading!.title);
          if (again) { reading = again; pages = paginate(view, again); page = Math.min(page, pages.length - 1); } else reading = null;
        }
        sel = Math.min(sel, Math.max(0, notes.length - 1));
        draw(view);
      }, 150);
    });
  },
  async input(gesture, ui) {
    const its = reading ? items(reading) : [];
    if (reading && its.length) {
      if (gesture === "tap") {
        // The next item; after the last one, back to the notes.
        if (item + 1 < its.length) { item++; draw(ui, 1); } else { reading = null; turn = -1; draw(ui); }
      } else if (gesture === "double") {
        const it = its[item], rows = reading.body.split("\n"), m = ITEM.exec(rows[it.line])!;
        rows[it.line] = `${m[1] || "- "}[${it.done ? " " : "x"}] ${m[4]}`;
        reading.body = rows.join("\n");
        await saveNotes(notes);
        draw(ui);
      }
      return;
    }
    if (reading) {
      if (gesture === "double" || page + 1 >= pages.length) { reading = null; turn = -1; draw(ui); return; }
      page++;
      turn = 1;
      draw(ui);
      return;
    }
    if (!notes.length) return;
    if (gesture === "tap") { sel = (sel + 1) % notes.length; draw(ui, 1); }
    else if (gesture === "double") { open(ui, notes[sel]); turn = 1; draw(ui); }
  },
  stop() {
    view = null;
    unwatch?.();
    unwatch = null;
  },
} satisfies App;
