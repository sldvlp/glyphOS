// SPDX-License-Identifier: GPL-3.0-or-later
// Notes: a teleprompter for talks, a recipe while you cook, a checklist. Your notes in a
// Markdown file, a slide at a time: tap goes on, double tap back.
//   On a computer: ~/Documents/glyphOS/notes.md if it is there, otherwise apps/notes/notes.md.
//   In the phone app: the Notes page.
//   "# A title" starts a slide; so does "---". Long slides go on over more pages.
// Save, and the glasses show the new version.
import type { App, UI } from "../../runtime/src/api.ts";
import { platform } from "../../runtime/src/platform.ts";

const LINES = 4, WIDTH = 560;
let text = "";

interface Slide { title: string; lines: string[] }
let slides: Slide[] = [];
let at = 0;
let view: UI | null = null;

function load(ui: UI) {
  const out: Slide[] = [];
  let title = "Notes", body: string[] = [];
  const flush = () => {
    const lines = body.join("\n").trim().split(/\n/)
      .map(l => l.replace(/^\s*[-*]\s+/, "- ").replace(/\*\*|__|`/g, ""))
      .flatMap(l => (l.trim() ? ui.wrap(l, WIDTH) : []));
    if (!lines.length && title === "Notes") return;
    for (let i = 0; i < Math.max(1, lines.length); i += LINES) {
      out.push({ title: i ? `${title} (more)` : title, lines: lines.slice(i, i + LINES) });
    }
  };
  for (const line of text.split(/\r?\n/)) {
    const h = /^#{1,3}\s+(.*)/.exec(line);
    if (h || /^---+\s*$/.test(line)) {
      flush();
      title = h ? h[1].trim() : title;
      body = [];
    } else {
      body.push(line);
    }
  }
  flush();
  slides = out.length ? out : [{ title: "Notes", lines: ["Nothing yet:", platform().kind === "mobile" ? "write them in the app" : "write ~/Documents/glyphOS/notes.md"] }];
  at = Math.min(at, slides.length - 1);
}

function draw(ui: UI, dir = 0) {
  const slide = slides[at];
  const s = ui.screen().header(slide.title, `${at + 1} / ${slides.length}`);
  slide.lines.forEach((line, i) => {
    // The new slide's lines come in from the side you went, one after the other.
    const x = dir ? ui.move(40 + dir * 36, 40, 300, { delay: i * 40, curve: "outCubic" }) : 40;
    s.text(line, x, 48 + i * 30, { level: line.startsWith("- ") ? 12 : 15 });
  });
  // Where you are: a thin line along the bottom.
  const w = Math.round(((at + 1) / slides.length) * 560);
  s.box(40, 172, 560, 2, { fill: 2, radius: 1 });
  s.box(40, 172, w, 2, { fill: 10, radius: 1 });
  ui.show(s);
}

let unwatch: (() => void) | null = null;
let pending: ReturnType<typeof setTimeout> | null = null;

async function read(): Promise<void> {
  text = (await platform().readText("notes")) ?? "";
}

export default {
  name: "Notes",
  async start(ui) {
    view = ui;
    await read();
    load(ui);
    draw(ui);
    // Changed: the slide on show again, as it now reads.
    unwatch ??= platform().watchText("notes", () => {
      if (pending) clearTimeout(pending);
      pending = setTimeout(async () => {
        await read();
        if (view) { load(view); draw(view); }
      }, 150);
    });
  },
  input(gesture, ui) {
    const dir = gesture === "tap" ? 1 : -1;
    const next = at + dir;
    if (next < 0 || next >= slides.length) return;
    at = next;
    draw(ui, dir);
  },
  stop() {
    view = null;
    unwatch?.();
    unwatch = null;
  },
} satisfies App;
