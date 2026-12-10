// SPDX-License-Identifier: GPL-3.0-or-later
// Juno, as an app: the same Juno that answers over everything (the right bar held anywhere; the
// left one on the Dashboard), on a page of its own, where the conversation stays on show.
//   Tap: talk (it listens until you pause, or until the next tap); on a long answer, the next page.
//   Double tap: stop listening.
// Juno itself is runtime/src/juno.ts: this only draws it.
import type { App, UI } from "../../runtime/src/api.ts";
import { juno } from "../../runtime/src/juno.ts";
import { drawVisual, visualPages } from "../../runtime/src/visual.ts";

const WIDTH = 560;
let view: UI | null = null;
let off: (() => void) | null = null;
let drawnAt = 0;
let shown = "";
let page = 0; // of the answer on show: what it drew first, then its words
let shownReply = "";

/** The answer's pages here: the words, four lines each (the smaller reading font), then the visual's. */
function answerPages(ui: UI): { visual: number; text: string[][] } {
  const v = juno.visual ? visualPages(juno.visual, ui) : 0;
  const lines = juno.reply ? ui.wrap(juno.reply, WIDTH, "read") : [];
  const text: string[][] = [];
  // The whole message first, four lines a page; then what it drew (a table, a list, a chart).
  for (let i = 0; i < lines.length; i += 4) text.push(lines.slice(i, i + 4));
  return { visual: v, text };
}

function draw(ui: UI): void {
  const st = juno.state;
  // Not again for nothing: the voice moves the bars a few times a second at most.
  if (juno.reply + juno.question !== shownReply) { shownReply = juno.reply + juno.question; page = 0; }
  const key = `${st}|${page}|${juno.question}|${juno.reply}|${juno.heardSoFar}|${st === "listening" ? Math.round(juno.level * 6) : ""}`;
  if (key === shown) return;
  if (st === "listening" && Date.now() - drawnAt < 220 && shown.startsWith("listening")) return;
  shown = key;
  drawnAt = Date.now();
  const s = ui.screen();
  if (st === "listening" || st === "sending") {
    s.header("Juno", "");
    s.text("LISTENING", 320, 44, { font: "small", center: true, level: 9 });
    // What it hears so far, written as you speak.
    if (juno.heardSoFar) ui.wrap(`«${juno.heardSoFar}»`, WIDTH).slice(-1).forEach(l => s.text(l, 320, 136, { center: true, level: 11 }));
    // A wave that follows your voice: thin bars swinging, taller in the middle and as you speak louder.
    const BARS = 41, cy = 98, gap = 11, x0 = 320 - ((BARS - 1) * gap) / 2;
    const loud = Math.min(1, juno.level);
    for (let i = 0; i < BARS; i++) {
      const k = Math.abs(i - (BARS - 1) / 2) / ((BARS - 1) / 2);
      const reach = Math.max(2, Math.round((1 - k * k) * 30 * loud));
      const h = ui.wave(Math.max(1, Math.round(reach * 0.15)), reach, 520 + ((i * 137) % 5) * 90, { phase: i * 97 });
      const x = Math.round(x0 + i * gap), level = k < 0.5 ? 15 : k < 0.8 ? 11 : 7;
      s.line(x, h.neg().add(cy), x, h.add(cy), level);
    }
    s.hints(["tap", "send"], ["double", "stop"]);
  } else if (st === "thinking") {
    s.header("Juno", "");
    const asked = juno.heardSoFar || juno.question;
    if (asked) ui.wrap(`«${asked}»`, WIDTH).slice(0, 2).forEach((l, i) => s.text(l, 40, 120 + i * 28, { level: 11 }));
    const word = "Thinking", w = ui.measure(word), x = Math.round(320 - (w + 46) / 2);
    s.text(word, x, 84, { level: 15 });
    for (let i = 0; i < 3; i++) s.box(x + w + 10 + i * 13, ui.wave(104, 92, 900, { phase: -i * 150 }), 6, 6, { fill: 15, radius: 3 });
  } else if (juno.reply || juno.visual) {
    const { visual, text } = answerPages(ui);
    const pages = visual + text.length || 1;
    s.header("Juno", pages > 1 ? `${page + 1} / ${pages}` : "");
    if (page >= text.length && juno.visual) {
      // What it drew, after the words: the question above it, small.
      s.text(fit(ui, juno.question), 40, 44, { font: "small", level: 7 });
      drawVisual(s, ui, juno.visual, page - text.length, juno.visual.title ? 90 : 72);
    } else {
      s.text(fit(ui, juno.question), 40, 44, { font: "small", level: 7 });
      (text[page] ?? []).forEach((l, i) => s.text(l, 40, 68 + i * 25, { font: "read", level: st === "error" ? 11 : 15 }));
    }
    s.hints(["tap", page + 1 < pages ? "next" : "talk"]);
  } else {
    s.header("Juno", "");
    s.text("Tap and speak", 320, 66, { center: true, level: 15 });
    s.text("or hold the right bar, anywhere", 320, 102, { center: true, font: "small", level: 7 });
    s.hints(["tap", "talk"]);
  }
  ui.show(s);
}

/** The question on one line: cut to the width, with "..." when it was longer. */
function fit(ui: UI, text: string): string {
  let t = text.toUpperCase();
  if (ui.measure(t, "small") <= WIDTH) return t;
  while (t.length > 3 && ui.measure(`${t}...`, "small") > WIDTH) t = t.slice(0, -1);
  return `${t.trimEnd()}...`;
}

export default {
  name: "Juno",
  talks: true,
  juno: {
    does: {
      en: ["Juno as an app: the conversation on show, with its lists, tables and charts"],
      it: ["Juno come app: la conversazione a schermo, con liste, tabelle e grafici"],
    },
  },
  start(ui) {
    view = ui;
    shown = "";
    juno.appOnShow = true;
    juno.quiet();
    off = juno.onChange(() => { if (view) draw(view); });
    draw(ui);
  },
  input(gesture, ui) {
    if (gesture === "tap") {
      const { visual, text } = answerPages(ui);
      if (juno.state === "listening") juno.send();
      else if ((juno.reply || juno.visual) && page + 1 < visual + text.length && juno.state !== "thinking") { page++; shown = ""; draw(ui); }
      else if (juno.state !== "thinking" && juno.state !== "sending") juno.listen(on => ui.listen(on));
    } else if (gesture === "double") {
      juno.cancel();
    }
  },
  stop() {
    juno.cancel();
    juno.appOnShow = false;
    off?.();
    off = null;
    view = null;
  },
} satisfies App;
