// SPDX-License-Identifier: GPL-3.0-or-later
// A teleprompter that follows your voice: write the speech in the phone app, open this, and read.
// It hears you (the glasses' microphone), finds where you are in the text and scrolls to it: slow
// down, skip a sentence, go back — it follows. Tap: a line on by hand. Double tap: listening on
// and off (from the last line: back to the start).
import type { App, UI } from "../../runtime/src/api.ts";
import { missing, transcribe } from "../../runtime/src/ai.ts";
import { Segmenter, concat } from "../../runtime/src/audio.ts";
import { config } from "../../runtime/src/config.ts";
import { platform } from "../../runtime/src/platform.ts";

const WIDTH = 560, ROW = 30, TOP = 46;
// Until a speech is written: what this is, in the user's language.
const SAMPLE: Record<string, string> = {
  en: "Write your speech in the glyphOS app on the phone, under Teleprompter. Then open it here and read it out loud. The text moves on as you speak, at your own pace. If you stop, it waits. If you skip a line, it finds you again.",
  it: "Scriva il discorso nell'app glyphOS sul telefono, alla voce Teleprompter. Poi lo apra qui e lo legga ad alta voce. Il testo avanza mentre parla, al suo ritmo. Se si ferma, aspetta. Se salta una riga, la ritrova.",
  es: "Escribe tu discurso en la app glyphOS del teléfono, en Teleprompter. Luego ábrelo aquí y léelo en voz alta. El texto avanza mientras hablas, a tu ritmo. Si te paras, espera. Si te saltas una línea, te vuelve a encontrar.",
  fr: "Écris ton discours dans l'app glyphOS du téléphone, dans Téléprompteur. Puis ouvre-le ici et lis-le à voix haute. Le texte avance pendant que tu parles, à ton rythme. Si tu t'arrêtes, il attend. Si tu sautes une ligne, il te retrouve.",
  de: "Schreib deine Rede in der glyphOS-App auf dem Telefon, unter Teleprompter. Dann öffne sie hier und lies sie laut vor. Der Text läuft mit, während du sprichst, in deinem Tempo. Hältst du an, wartet er. Überspringst du eine Zeile, findet er dich wieder.",
  pt: "Escreve o teu discurso na app glyphOS do telefone, em Teleponto. Depois abre-o aqui e lê-o em voz alta. O texto avança enquanto falas, ao teu ritmo. Se parares, espera. Se saltares uma linha, volta a encontrar-te.",
};

type Line = { text: string; first: number; last: number }; // the words it holds, by their number
let lines: Line[] = [];
let script: string[] = [];   // every word, as it is compared (lower case, no accents or signs)
let at = 0;                  // the word being read
let shown = -1;              // the line on show as the current one
let on = false;
let error = "";
let busy = false;
let view: UI | null = null;
let unwatch: (() => void) | null = null;

const plain = (w: string) => w.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]/g, "");
const same = (a: string, b: string) => a === b || (a.length > 3 && b.length > 3 && (a.startsWith(b.slice(0, 4)) || b.startsWith(a.slice(0, 4))));

async function load(ui: UI): Promise<void> {
  const text = ((await platform().readText("teleprompter").catch(() => null)) ?? "").trim() || (SAMPLE[(config().ai.me || "it").slice(0, 2)] ?? SAMPLE.en);
  lines = [];
  script = [];
  for (const para of text.split(/\n+/)) {
    for (const row of ui.wrap(para.trim(), WIDTH)) {
      const ws = row.split(/\s+/).map(plain).filter(Boolean);
      if (!ws.length) continue;
      lines.push({ text: row, first: script.length, last: script.length + ws.length - 1 });
      script.push(...ws);
    }
  }
  at = Math.min(at, Math.max(0, script.length - 1));
}

const lineOf = (word: number) => Math.max(0, lines.findIndex(l => word <= l.last));

/** Where the words just heard end in the text: looked for from a little behind to well ahead. */
function follow(heard: string): void {
  const h = heard.split(/\s+/).map(plain).filter(Boolean).slice(-8);
  if (h.length < 2) return;
  let best = -1, score = 0;
  for (let end = Math.max(0, at - 6); end < Math.min(script.length, at + 70); end++) {
    let hits = 0;
    for (let i = 0; i < h.length && end - i >= 0; i++) if (same(h[h.length - 1 - i], script[end - i])) hits++;
    // The nearest good match wins: a phrase said twice in the speech is not jumped to.
    if (hits > score || (hits === score && best >= 0 && Math.abs(end - at) < Math.abs(best - at))) { score = hits; best = end; }
  }
  if (best >= 0 && score >= Math.max(2, Math.ceil(h.length / 2))) at = Math.min(script.length - 1, best + 1);
}

const waiting: Int16Array[] = [];
async function pump(): Promise<void> {
  if (busy) return;
  busy = true;
  while (waiting.length) {
    const speech = concat(waiting.splice(0));
    try {
      const heard = await transcribe(speech, config().ai.me || "it", true);
      error = "";
      if (heard.text) follow(heard.text);
    } catch (e) {
      error = (e as Error).message;
    }
    if (view) draw(view);
  }
  busy = false;
}
// Short pieces, so it keeps up: a breath, or two and a half seconds at most.
const segmenter = new Segmenter(speech => { waiting.push(speech); void pump(); }, 300, 2500);

function draw(ui: UI): void {
  const cur = lineOf(at), end = at >= script.length - 1 && cur === lines.length - 1;
  const moved = shown >= 0 && cur !== shown ? cur - shown : 0;
  shown = cur;
  const s = ui.screen().header("Teleprompter", end ? "END" : on ? "LISTENING" : "PAUSED");
  // The line being read second from the top, bright; the one before it dim, the next ones behind.
  // A new line: they all move up into place together.
  const glide = moved ? ui.move(Math.max(-2, Math.min(2, moved)) * ROW, 0, 260, { curve: "outCubic" }) : null;
  for (let k = cur - 1; k <= cur + 2; k++) {
    const l = lines[k];
    if (!l) continue;
    const y = TOP + (k - cur + 1) * ROW;
    s.text(l.text, 40, glide ? (glide as any).add(y) : y, { level: k === cur ? 15 : k < cur ? 4 : k === cur + 1 ? 9 : 6, clip: { x: 0, y: TOP - 4, width: 640, height: ROW * 4 + 4 } });
  }
  const w = Math.round(((at + 1) / Math.max(1, script.length)) * 560);
  s.box(40, 170, 560, 2, { fill: 2, radius: 1 });
  s.box(40, 170, w, 2, { fill: 11, radius: 1 });
  if (error) s.text(ui.wrap(error, WIDTH, "small")[0] ?? "", 40, 178, { font: "small", level: 9 });
  else s.hints(["tap", "next line"], ["double", end ? "start again" : on ? "pause" : "listen"]);
  ui.show(s);
}

function listen(ui: UI, yes: boolean): void {
  const lack = yes ? missing("speech") : null;
  error = lack ?? "";
  on = yes && !lack;
  ui.listen(on);
  if (!on) segmenter.flush();
}

export default {
  name: "Teleprompter",
  juno: {
    does: { en: ["A teleprompter that follows your voice as you read your speech"], it: ["Un teleprompter che segue la sua voce mentre legge il discorso"] },
    say: { en: ["open the teleprompter"], it: ["apri il teleprompter"] },
  },
  talks: true,
  async start(ui) {
    view = ui;
    shown = -1;
    await load(ui);
    listen(ui, true);
    draw(ui);
    unwatch ??= platform().watchText("teleprompter", () => { void load(ui).then(() => { at = 0; shown = -1; if (view) draw(view); }); });
  },
  input(gesture, ui) {
    if (gesture === "tap") {
      const next = lines[lineOf(at) + 1];
      at = next ? next.first : script.length - 1;
    } else if (gesture === "double") {
      if (at >= script.length - 1) { at = 0; shown = -1; listen(ui, true); }
      else listen(ui, !on);
    } else return;
    draw(ui);
  },
  audio(pcm) {
    if (on) segmenter.push(pcm);
  },
  stop() {
    if (on) view?.listen(false);
    on = false;
    view = null;
    unwatch?.();
    unwatch = null;
  },
} satisfies App;
