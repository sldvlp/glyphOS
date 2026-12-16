// SPDX-License-Identifier: GPL-3.0-or-later
// The translator: whatever language is spoken around you comes up in yours, as subtitles, while
// it is being said. "Yours" is the language of the app (Settings → Language: the one the
// Dashboard and every app are in); the language heard is found by itself. It listens as soon as
// it opens. The line being said is the bright one; the ones before it stay above, dimmer; what
// was actually said, in its own language, is small at the top. It never pauses: double tap clears.
import type { App, UI } from "../../runtime/src/api.ts";
import { languageIn, missing, transcribe, translate, translatorNeeds, hearing } from "../../runtime/src/ai.ts";
import { Segmenter, concat, Spoken } from "../../runtime/src/audio.ts";
import { config } from "../../runtime/src/config.ts";

const WIDTH = 560;
let on = false;
/** The subtitles so far: each thing said, in the user's language (the last few are on show). */
const subs: string[] = [];
let original = "";   // the last thing said, as it was said
let from = "";       // and its language
let busy = 0;
let error = "";
let view: UI | null = null;
let heardAt = 0;
let trailing = false;
let retry: ReturnType<typeof setInterval> | null = null;

/** The user's language: the app's (one setting for the Dashboard, the apps and Juno). */
const mine = () => (config().ai.translateInto || config().ai.me || config().ai.translateTo || "it").slice(0, 2);

/* One piece at a time; what came meanwhile goes together (the phone recognizes one at a time). */
const waiting: Int16Array[] = [];
async function pump(): Promise<void> {
  if (busy) return;
  while (waiting.length) {
    const speech = concat(waiting.splice(0));
    busy = 1;
    if (view) draw(view);
    try {
      const heard = await transcribe(speech, hearing("translate") ?? spoken.get());
      spoken.heard(heard.text, heard.language);
      if (heard.text) {
        const to = mine();
        const lang = (heard.language ?? "").slice(0, 2);
        // Said in the user's own language: written as it is. Anything else: into theirs.
        // What was said, at once, while its translation is made.
        original = heard.text;
        from = lang;
        if (view) draw(view);
        const t = lang === to ? { text: heard.text, from: to } : await translate(heard.text, to, to, heard.language);
        from = lang || (t.from ?? "").slice(0, 2);
        if (t.text.trim()) subs.push(t.text.trim());
        if (subs.length > 12) subs.splice(0, subs.length - 12);
      }
      error = "";
    } catch (e) {
      error = (e as Error).message;
    }
    busy = 0;
    if (view) draw(view);
  }
}
// Whole sentences (a real pause, or seven seconds at most): pieces of three seconds cut words in
// half, and a sentence cut in two translates badly. The original shows at once, then its translation.
const spoken = new Spoken(); // the language being spoken, kept between pieces (audio.ts)
const segmenter = new Segmenter(async speech => {
  waiting.push(speech);
  void pump();
}, 650, 7000);

function draw(ui: UI): void {
  const s = ui.screen().header("Translate", on ? (busy ? "TRANSLATING..." : "LISTENING") : "GETTING READY");
  if (!subs.length) {
    if (error) {
      // Errors can be long: wrapped, as many lines as fit.
      const lines = ui.wrap(error, WIDTH).slice(0, 4);
      lines.forEach((l, i) => s.text(l, 320, 96 - lines.length * 14 + i * 28, { center: true, level: 12 }));
    } else {
      s.text(on ? "Listening to the people around you" : "Getting ready...", 320, 78, { center: true, level: on ? 13 : 7 });
      s.text((INTO[mine()] ?? INTO.en).replace("{l}", languageIn(mine(), mine()).toLowerCase()), 320, 112, { center: true, font: "small", level: 6 });
    }

    ui.show(s);
    return;
  }
  // Above, small: what was said, as it was said, under its language's name (in the user's own
  // language: "INGLESE"). A hairline. Below, large: the subtitles, the newest bright.
  const foreign = !!from && from !== mine();
  if (foreign) {
    s.text(languageIn(from, mine()).toUpperCase(), 40, 40, { font: "small", level: 5 });
    const o = ui.wrap(original, WIDTH, "small").slice(-2);
    o.forEach((l, i) => s.text(l, 40, 58 + i * 16, { font: "small", level: 8 }));
    s.line(40, 96, 600, 96, 3);
  }
  const top = foreign ? 106 : 64, room = foreign ? 3 : 4;
  const rows: { text: string; fresh: boolean }[] = [];
  subs.slice(-room).forEach((t, k, all) => ui.wrap(t, WIDTH).forEach(text => rows.push({ text, fresh: k === all.length - 1 })));
  const show = rows.slice(-room);
  show.forEach((r, i) => {
    const y = top + i * 28;
    s.text(r.text, 40, r.fresh ? ui.move(y + 10, y, 220, { curve: "outCubic" }) : y, { level: r.fresh ? 15 : 6 });
  });
  const hint = error || (translatorNeeds ? NEEDS[mine()] ?? NEEDS.en : "");
  if (hint) s.text(ui.wrap(hint, WIDTH, "small")[0] ?? "", 40, 186, { font: "small", level: 9 });
  ui.show(s);
}

/* Under "Listening": what it does, in the user's language, with that language's own name. */
const INTO: Record<string, string> = {
  en: "any language, into {l}", it: "qualsiasi lingua, in {l}", es: "cualquier idioma, al {l}",
  fr: "toute langue, en {l}", de: "jede Sprache, auf {l}", pt: "qualquer lingua, para {l}",
};

/* The iPhone's translator has the two languages to download: said once, in the user's language. */
const NEEDS: Record<string, string> = {
  en: "Faster: iPhone Settings, Apps, Translate, download the languages",
  it: "Piu veloce: Impostazioni iPhone, App, Traduci, scarica le lingue",
  es: "Mas rapido: Ajustes del iPhone, Apps, Traducir, descarga los idiomas",
  fr: "Plus rapide : Reglages iPhone, Apps, Traduire, telecharge les langues",
  de: "Schneller: iPhone-Einstellungen, Apps, Ubersetzen, Sprachen laden",
  pt: "Mais rapido: Definicoes do iPhone, Apps, Traduzir, descarrega as linguas",
};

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
    does: {"en": ["The translator: what is said around you, in any language, as subtitles in yours"], "it": ["Il traduttore: quello che dicono intorno a lei, in qualsiasi lingua, come sottotitoli nella sua"]},
    say: {"en": ["open the translator"], "it": ["apri il traduttore"]},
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
    // It runs by itself from the moment it opens to the moment it is left: no pause, nothing to
    // start. A tap only tries again when it could not start (the transcription still loading).
    if (gesture === "tap") { if (!on) listen(ui, true); }
    else if (gesture === "double") { subs.length = 0; original = ""; draw(ui); } // a clean page
  },
  audio(pcm) {
    heardAt = Date.now();
    if (on || trailing) segmenter.push(pcm);
  },
  stop() {
    if (retry) { clearInterval(retry); retry = null; }
    if (on) { segmenter.flush(); view?.listen(false); }
    on = false;
    view = null;
  },
} satisfies App;
