// SPDX-License-Identifier: GPL-3.0-or-later
// Live transcript: what is said around you, as text on the glasses, in whatever language it is.
// Tap: start / stop listening. Hold: listen while you hold. (The left bar held 3 s: back to its page.)
// The text is cut at each pause and sent to the speech service of the settings.
import type { App, UI } from "../../runtime/src/api.ts";
import { missing, transcribe, hearing } from "../../runtime/src/ai.ts";
import { Segmenter, concat, whenQuiet } from "../../runtime/src/audio.ts";

const WIDTH = 560, LINES = 4;
let on = false;
let lines: { text: string; lang?: string }[] = [];
let busy = 0;
let error = "";
let view: UI | null = null;
let heardAt = 0;
let trailing = false;
let silentTimer: ReturnType<typeof setTimeout> | undefined;

/*
 * One piece at a time (the phone recognizes one at a time: pieces sent all together queued up
 * and it stopped). Pieces that came meanwhile go together, as one: it never falls behind.
 */
const waiting: Int16Array[] = [];
async function pump(): Promise<void> {
  if (busy) return;
  while (waiting.length) {
    const speech = concat(waiting.splice(0));
    busy = 1;
    if (view) draw(view);
    try {
      const t = await transcribe(speech, hearing("transcribe"));
      if (t.text) {
        for (const l of (view?.wrap(t.text, WIDTH) ?? [t.text])) lines.push({ text: l, lang: t.language });
        lines = lines.slice(-40);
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
}, 450, 4000); // short pieces: the words come sooner

function draw(ui: UI): void {
  const lang = [...lines].reverse().find(l => l.lang)?.lang;
  const s = ui.screen().header("Transcript", on ? (busy ? "LISTENING ..." : "LISTENING") + (lang ? `  ${lang.toUpperCase()}` : "") : "PAUSED");
  const show = lines.slice(-LINES);
  if (!show.length && error) {
    const lines = ui.wrap(error, WIDTH).slice(0, 4);
    lines.forEach((l, i) => s.text(l, 320, 96 - lines.length * 14 + i * 28, { center: true, level: 12 }));
  } else if (!show.length) {
    s.text(on ? "Speak: the words come here" : "Tap to start", 320, 90, { center: true, level: 7 });
  }
  show.forEach((l, i) => s.text(l.text, 40, 50 + i * 30, { level: i === show.length - 1 ? 15 : 9 }));
  if (error && show.length) s.text(ui.wrap(error, WIDTH, "small")[0] ?? "", 40, 172, { font: "small", level: 10 });
  else s.hints(["tap", on ? "stop" : "start"]);
  ui.show(s);
}

function listen(ui: UI, yes: boolean): void {
  const lack = missing("speech");
  if (yes && lack) { error = lack; draw(ui); return; }
  on = yes;
  ui.listen(yes);
  clearTimeout(silentTimer);
  if (yes) {
    const since = Date.now();
    silentTimer = setTimeout(() => {
      if (on && heardAt < since) { error = "No sound from the glasses' microphone"; if (view) draw(view); }
    }, 3000);
  }
  if (!yes) segmenter.flush();
  draw(ui);
}

export default {
  name: "Transcribe",
  // What Juno can do with it ("cosa sai fare?" lists it).
  juno: {
    does: {"en": ["Writes down what is said around you"], "it": ["Scrive quello che si dice intorno a lei"]},
    say: {"en": ["transcribe"], "it": ["trascrivi"]},
  },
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
    if (error.startsWith("No sound")) { error = ""; if (view) draw(view); }
    if (on || trailing) segmenter.push(pcm);
  },
  stop() {
    clearTimeout(silentTimer);
    if (on) segmenter.flush();
    on = false;
    view = null;
  },
} satisfies App;
