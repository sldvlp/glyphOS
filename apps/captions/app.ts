// SPDX-License-Identifier: GPL-3.0-or-later
// Live captions: what is said around you, written on the lenses while it is being said, in the
// language it is said in (nothing is translated: that is the Translator). It listens as soon as
// it opens and runs on by itself until it is left: nothing to start, nothing to pause. The line
// being said is the bright one; the ones before it stay above, dimmer. Double tap: a clean page.
import type { App, UI } from "../../runtime/src/api.ts";
import { missing, transcribe, hearing } from "../../runtime/src/ai.ts";
import { Segmenter, concat } from "../../runtime/src/audio.ts";

const WIDTH = 560, ROWS = 4, TOP = 50, PITCH = 30;
let on = false;
/** What was said so far, a piece at a time (the last few are on show). */
const said: string[] = [];
let lang = "";       // the language of the last piece
let busy = false;
let error = "";
let view: UI | null = null;
let retry: ReturnType<typeof setInterval> | null = null;

/* One piece at a time; what came meanwhile goes together (the phone recognizes one at a time). */
const waiting: Int16Array[] = [];
async function pump(): Promise<void> {
  if (busy) return;
  while (waiting.length) {
    const speech = concat(waiting.splice(0));
    busy = true;
    try {
      const heard = await transcribe(speech, hearing("captions"));
      if (heard.text) {
        said.push(heard.text);
        if (said.length > 16) said.splice(0, said.length - 16);
        lang = (heard.language ?? lang).slice(0, 2);
      }
      error = heard.error ?? "";
    } catch (e) {
      error = (e as Error).message;
    }
    busy = false;
    if (view) draw(view);
  }
}
// Short pieces, so the captions keep up with who is speaking: a pause, or three seconds at most.
const segmenter = new Segmenter(async speech => {
  waiting.push(speech);
  void pump();
}, 350, 3000);

function draw(ui: UI): void {
  const s = ui.screen().header("Captions", on ? `LISTENING${lang ? `  ${lang.toUpperCase()}` : ""}` : "GETTING READY");
  if (!said.length) {
    if (error) {
      const lines = ui.wrap(error, WIDTH).slice(0, 4);
      lines.forEach((l, i) => s.text(l, 320, 96 - lines.length * 14 + i * 28, { center: true, level: 12 }));
    } else {
      s.text(on ? "Listening to the people around you" : "Getting ready...", 320, 78, { center: true, level: on ? 13 : 7 });
      s.text("their words, written here as they speak", 320, 112, { center: true, font: "small", level: 6 });
    }
    ui.show(s);
    return;
  }
  // The last pieces, wrapped; the newest is the bright one and rises into place.
  const rows: { text: string; fresh: boolean }[] = [];
  said.slice(-ROWS).forEach((t, k, all) => ui.wrap(t, WIDTH).forEach(text => rows.push({ text, fresh: k === all.length - 1 })));
  rows.slice(-ROWS).forEach((r, i) => {
    const y = TOP + i * PITCH;
    s.text(r.text, 40, r.fresh ? ui.move(y + 10, y, 220, { curve: "outCubic" }) : y, { level: r.fresh ? 15 : 7 });
  });
  if (error) s.text(ui.wrap(error, WIDTH, "small")[0] ?? "", 40, 180, { font: "small", level: 9 });
  ui.show(s);
}

function listen(ui: UI, yes: boolean): void {
  const lack = missing("speech");
  if (yes && lack) { error = lack; draw(ui); return; }
  on = yes;
  if (yes) error = "";
  ui.listen(yes);
  if (!yes) segmenter.flush();
  draw(ui);
}

export default {
  name: "Captions",
  // What Juno can do with it ("cosa sai fare?" lists it).
  juno: {
    does: { en: ["Live captions: what people around you say, written on the lenses as they say it"], it: ["I sottotitoli dal vivo: quello che dicono intorno a lei, scritto sulle lenti mentre lo dicono"] },
    say: { en: ["open the captions"], it: ["apri i sottotitoli"] },
  },
  talks: true,
  start(ui) {
    view = ui;
    // Open: it listens at once, and goes on until the app is left. Not ready yet (the
    // transcription loading after an install): it starts by itself as soon as it is.
    listen(ui, true);
    if (retry) clearInterval(retry);
    retry = setInterval(() => { if (view && !on) listen(view, true); }, 3000);
  },
  input(gesture, ui) {
    if (gesture === "tap") { if (!on) listen(ui, true); }
    else if (gesture === "double") { said.length = 0; error = ""; draw(ui); } // a clean page
  },
  audio(pcm) {
    if (on) segmenter.push(pcm);
  },
  stop() {
    if (retry) { clearInterval(retry); retry = null; }
    if (on) { segmenter.flush(); view?.listen(false); }
    on = false;
    view = null;
  },
} satisfies App;
