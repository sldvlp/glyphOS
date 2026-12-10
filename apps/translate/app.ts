// SPDX-License-Identifier: GPL-3.0-or-later
// Live translation: whatever language is spoken, it comes up in yours (settings: "translate to");
// what you say in yours, in the other one (settings: "translate from"), so a conversation works
// both ways. It listens as soon as it opens: what is said above, in its language; below, the
// translation. Tap: pause / listen. Hold: listen while you hold. (The left bar held 3 s: back to its page.)
import type { App, UI } from "../../runtime/src/api.ts";
import { languageName, missing, transcribe, translate, hearing } from "../../runtime/src/ai.ts";
import { Segmenter, concat, whenQuiet } from "../../runtime/src/audio.ts";
import { config } from "../../runtime/src/config.ts";

const WIDTH = 560;
let on = false;
let last: { from: string; original: string; text: string } | null = null;
let busy = 0;
let error = "";
let view: UI | null = null;
let heardAt = 0;
/** The language heard last that is not yours: what you say goes into it (auto, nothing to set). */
let theirs = "";
let trailing = false;

/* One piece at a time; what came meanwhile goes together (the phone recognizes one at a time). */
const waiting: Int16Array[] = [];
async function pump(): Promise<void> {
  if (busy) return;
  while (waiting.length) {
  const speech = concat(waiting.splice(0));
  busy = 1;
  if (view) draw(view);
  try {
    const heard = await transcribe(speech, hearing("translate"));
    if (heard.text) {
      const { translateTo } = config().ai;
      const other = theirs || (translateTo === "en" ? "it" : "en");
      const t = await translate(heard.text, translateTo, other, heard.language);
      const from = (heard.language ?? t.from).slice(0, 2);
      if (from && from !== "?" && from !== translateTo) theirs = from;
      last = { from, original: heard.text, text: t.text };
    }
    error = "";
  } catch (e) {
    error = (e as Error).message;
  }
  busy = 0;
  if (view) draw(view);
  }
}
const segmenter = new Segmenter(async speech => {
  waiting.push(speech);
  void pump();
}, 500, 5000);

function draw(ui: UI): void {
  const { translateTo } = config().ai;
  const s = ui.screen().header("Translate", on ? (busy ? "TRANSLATING..." : "LISTENING") : "PAUSED");
  if (!last) {
    if (error) {
      // Errors can be long: wrapped, as many lines as fit.
      const lines = ui.wrap(error, WIDTH).slice(0, 4);
      lines.forEach((l, i) => s.text(l, 320, 96 - lines.length * 14 + i * 28, { center: true, level: 12 }));
    } else {
      s.text(on ? "Listening to the people around you" : "Tap to listen", 320, 78, { center: true, level: on ? 13 : 7 });
      s.text(`any language, into ${languageName(translateTo)}`, 320, 112, { center: true, font: "small", level: 6 });
    }
  } else {
    // Above: what was said, in its language. Below: the same in yours (or in theirs, if it was you).
    const to = last.from === translateTo ? (theirs || "en") : translateTo;
    s.text(languageName(last.from).toUpperCase(), 40, 44, { font: "small", level: 6 });
    ui.wrap(last.original, WIDTH, "small").slice(-2).forEach((l, i) => s.text(l, 40, 62 + i * 18, { font: "small", level: 10 }));
    s.box(40, 103, 560, 1, { fill: 3 });
    s.text(languageName(to).toUpperCase(), 40, 110, { font: "small", level: 9 });
    const lines = ui.wrap(last.text, WIDTH);
    lines.slice(-2).forEach((l, i) => s.text(l, 40, 128 + i * 26, { level: 15 }));
  }
  if (error && last) s.text(ui.wrap(error, WIDTH, "small")[0] ?? "", 40, 180, { font: "small", level: 10 });
  else if (!last) s.hints(["tap", on ? "pause" : "listen"]);
  ui.show(s);
}

function listen(ui: UI, yes: boolean): void {
  const lack = missing("speech") ?? missing("chat");
  if (yes && lack) { error = lack; draw(ui); return; }
  on = yes;
  ui.listen(yes);
  if (!yes) segmenter.flush();
  draw(ui);
}

export default {
  name: "Translate",
  // What Juno can do with it ("cosa sai fare?" lists it).
  juno: {
    does: {"en": ["Translates what is said around you, in front of your eyes"], "it": ["Traduce quello che dicono intorno a lei, davanti agli occhi"]},
    say: {"en": ["translate"], "it": ["traduci"]},
  },
  talks: true,
  start(ui) {
    view = ui;
    // Open: it listens at once.
    listen(ui, true);
  },
  input(gesture, ui) {
    if (gesture === "tap") listen(ui, !on);
    else if (gesture === "hold") { on = true; draw(ui); }
    else if (gesture === "release") {
      on = false;
      trailing = true; // the last pieces may still be on their way
      whenQuiet(() => heardAt, () => { trailing = false; segmenter.flush(); });
      draw(ui);
    }
  },
  audio(pcm) {
    heardAt = Date.now();
    if (on || trailing) segmenter.push(pcm);
  },
  stop() {
    if (on) { segmenter.flush(); view?.listen(false); }
    on = false;
    view = null;
  },
} satisfies App;
