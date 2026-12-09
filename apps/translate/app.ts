// SPDX-License-Identifier: GPL-3.0-or-later
// Live translation: whatever language is spoken, it comes up in yours (settings: "translate to");
// what you say in yours, in the other one (settings: "translate from"), so a conversation works
// both ways. Tap: start / stop. Hold: listen while you hold. Double tap: the carousel.
import type { App, UI } from "../../runtime/src/api.ts";
import { missing, transcribe, translate } from "../../runtime/src/ai.ts";
import { Segmenter, whenQuiet } from "../../runtime/src/audio.ts";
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

const segmenter = new Segmenter(async speech => {
  busy++;
  if (view) draw(view);
  try {
    const heard = await transcribe(speech);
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
  busy--;
  if (view) draw(view);
}, 500, 5000);

function draw(ui: UI): void {
  const { translateTo } = config().ai;
  const back = theirs || (translateTo === "en" ? "it" : "en");
  const right = on ? `${busy ? "... " : ""}${last ? last.from.toUpperCase() + " > " + (last.from === translateTo ? back : translateTo).toUpperCase() : "AUTO > " + translateTo.toUpperCase()}` : "PAUSED";
  const s = ui.screen().header("Translate", right);
  if (!last) {
    if (error) {
      // Errors can be long: wrapped, as many lines as fit.
      const lines = ui.wrap(error, WIDTH).slice(0, 4);
      lines.forEach((l, i) => s.text(l, 320, 96 - lines.length * 14 + i * 28, { center: true, level: 12 }));
    } else {
      s.text(on ? "Listening: speak, in any language" : "Tap to start", 320, 90, { center: true, level: 7 });
    }
  } else {
    ui.wrap(last.text, WIDTH).slice(0, 3).forEach((l, i) => s.text(l, 40, 50 + i * 30, { level: 15 }));
    s.text(ui.wrap(last.original, WIDTH, "small")[0] ?? "", 40, 146, { font: "small", level: 6 });
  }
  if (error && last) s.text(ui.wrap(error, WIDTH, "small")[0] ?? "", 40, 172, { font: "small", level: 10 });
  else s.hints(["tap", on ? "stop" : "start"], ["double", "carousel"]);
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
  talks: true,
  start(ui) {
    view = ui;
    draw(ui);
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
    if (on) segmenter.flush();
    on = false;
    view = null;
  },
} satisfies App;
