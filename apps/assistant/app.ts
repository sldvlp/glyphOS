// SPDX-License-Identifier: GPL-3.0-or-later
// The assistant. Hold the bar and speak; let go and it answers on the glasses. It can search the
// web, read a page, add to your notes, your calendar and your reminders, and start the Navigator.
// Who listens and who answers: the settings (ChatGPT, Claude, DeepSeek, a model at home, the phone's own).
// Tap: the next page of a long answer. (The left bar: the other pages.) It can say the answers too (settings).
import type { App, UI } from "../../runtime/src/api.ts";
import { chat, missing, transcribe, translate, type Tool, type Turn } from "../../runtime/src/ai.ts";
import { tr } from "../../runtime/src/lang.ts";
import { cleanAnswer, command, lang, languageOf, notIn, offTopic, say, systemPrompt, userTurn } from "../../runtime/src/jarvis.ts";
import { concat, level, whenQuiet } from "../../runtime/src/audio.ts";
import { config } from "../../runtime/src/config.ts";
import { platform } from "../../runtime/src/platform.ts";
import { assistantTools, cards, type WeatherCard } from "../../runtime/src/tools.ts";
import { assistantLink, takeIntent } from "../../runtime/src/intent.ts";
import { dayColumn, drop, icon, short, temp } from "../weather/draw.ts";

const WIDTH = 560, LINES = 4;
type State = "idle" | "listening" | "sending" | "thinking" | "answer" | "error";
let state: State = "idle";
let heard = "";
let lines: string[] = [];
let page = 0;
let doing = "";
let loudness = 0; // as the bars were last drawn
let voice = 0; // as it is now (smoothed)
let error = "";
let parts: Int16Array[] = [];
let history: Turn[] = [];
let view: UI | null = null;
let appNames: string[] = [];
let heardAt = 0;
let drawnAt = 0;
let heldAt = 0;
let handsFree = false; // the bar let go at once (the shortcut): listening until a tap
let card: WeatherCard | null = null;
let cardPages = 0; // pages the card takes before the text

const DOING: Record<string, string> = {
  web_search: "Searching the web", read_page: "Reading", create_note: "Writing a note", list_notes: "Looking at your notes",
  search_notes: "Looking in your notes", read_note: "Reading your note", delete_note: "Deleting a note", open_note: "Opening your note",
  add_event: "Adding to your calendar", add_reminder: "Setting a reminder", navigate_to: "Finding the way",
  get_weather: "Looking at the weather", open_app: "Opening it",
};

let spoken = "";
let toOpen = "";
/**
 * The tools a model may use, from the question's words. What glyphOS does itself (the weather, apps,
 * timers, the way somewhere, notes to write) never gets here: jarvis.ts does it, by the words. The
 * model gets the web, the notes to look in, the calendar and reminders, and only when asked about.
 */
const TOOL_WORDS: [RegExp, string[]][] = [
  [/\b(not[ae]|appunt|notes?|notiz|notas?)\b/i, ["list_notes", "search_notes", "read_note"]],
  [/calendar|evento|appuntament|riunion|agenda|meeting|event|cita\b|rendez|termin/i, ["add_event"]],
  [/promemoria|ricordami|reminder|remind me|recuérdame|rappelle|erinnere|lembra/i, ["add_reminder"]],
];
function toolsFor(question: string, all: Tool[]): Tool[] {
  const want = new Set<string>(["web_search", "read_page"]);
  for (const [re, names] of TOOL_WORDS) if (re.test(question)) for (const n of names) want.add(n);
  return all.filter(t => want.has(t.name));
}

let side: string[] = []; // the answer beside a one-day weather card
const textPages = () => (card?.days.length === 1 && lines.length && !restAfterSide ? 0 : Math.max(card ? 0 : 1, Math.ceil(lines.length / LINES)));
let restAfterSide = false;

let turn: -1 | 0 | 1 = 0; // the next draw is a new page of the answer: it slides in
function draw(ui: UI): void {
  const s = ui.screen(turn);
  turn = 0;
  if (state === "idle") {
    s.header("Assistant", "");
    s.text("Hold the bar and ask", 320, 70, { center: true, level: 15 });
    s.text(history.length ? "it remembers this conversation" : "search, notes, calendar, the way somewhere", 320, 104, { center: true, level: 6, font: "small" });
    s.hints(["hold", "talk"]);
  } else if (state === "listening" || state === "sending") {
    s.header("Listening", "");
    // A wave that follows your voice: thin bars swinging up and down, taller in the middle and
    // as you speak louder (the glasses move them on their own).
    const BARS = 45, cy = 104, gap = 10, x0 = 320 - ((BARS - 1) * gap) / 2;
    const loud = Math.min(1, 0.08 + loudness * 0.95);
    for (let i = 0; i < BARS; i++) {
      const k = Math.abs(i - (BARS - 1) / 2) / ((BARS - 1) / 2); // 0 in the middle, 1 at the ends
      const reach = Math.max(2, Math.round((1 - k * k) * 46 * loud));
      const low = Math.max(1, Math.round(reach * 0.15));
      const period = 520 + ((i * 137) % 5) * 90;
      const h = ui.wave(low, reach, period, { phase: i * 97 });
      const x = Math.round(x0 + i * gap), level = k < 0.5 ? 15 : k < 0.8 ? 11 : 7;
      s.line(x, h.neg().add(cy), x, h.add(cy), level);
      s.line(x + 1, h.neg().add(cy), x + 1, h.add(cy), level);
    }
    s.hints(handsFree ? ["tap", "send"] : ["release", "send"]);
  } else if (state === "thinking") {
    // Only this, in the middle: what it is doing, and three dots bouncing after it.
    const word = doing || "Thinking";
    const w = ui.measure(word);
    const x = Math.round(320 - (w + 46) / 2);
    s.text(word, x, 78, { level: 15 });
    for (let i = 0; i < 3; i++) {
      s.box(x + w + 10 + i * 13, ui.wave(98, 86, 900, { phase: -i * 150 }), 6, 6, { fill: 15, radius: 3 });
    }
    // A soft line under it, a light running along it.
    s.box(220, 128, 200, 1, { fill: 3 });
    s.box(220, 127, 200, 3, { fill: 13, clip: { x: ui.wave(180, 400, 2400), y: 120, width: 40, height: 12 } });
  } else if (state === "error") {
    s.header("Assistant", "");
    for (const [i, l] of ui.wrap(error, WIDTH).slice(0, 4).entries()) s.text(l, 40, 56 + i * 28, { level: 12 });
    s.hints(["hold", "try again"]);
  } else if (card && page < cardPages) {
    // The weather, drawn: one day beside the answer, or the days in columns.
    const pages = cardPages + textPages();
    s.header(card.place, pages > 1 ? `${page + 1} / ${pages}` : "");
    if (card.days.length === 1) {
      const d = card.days[0];
      const code = card.now && d.day === "TODAY" ? card.now.code : d.code;
      s.text(d.day, 40, 44, { font: "small", level: 9 });
      icon(s, ui, code, 40, 60, 40);
      temp(s, ui, card.now && d.day === "TODAY" ? card.now.temp : d.max, 92, 60, "digits");
      s.text(`${short(code)}`, 40, 104, { font: "small", level: 12 });
      s.text(`LOW ${Math.round(d.min)}  HIGH ${Math.round(d.max)}`, 40, 126, { font: "small", level: 9 });
      drop(s, 41, 150, 11, d.rain >= 50 ? 14 : 8);
      s.text(`RAIN ${d.rain}%`, 56, 150, { font: "small", level: d.rain >= 50 ? 13 : 6 });
      s.box(228, 50, 1, 116, { fill: 3 });
      side.slice(0, 4).forEach((l, i) => s.text(l, 244, 50 + i * 30, { level: 15 }));
    } else {
      const shown = card.days.slice(page * 4, page * 4 + 4);
      shown.forEach((d, i) => {
        const x = 40 + i * 145;
        if (i) s.box(x - 14, 46, 1, 120, { fill: 3 });
        dayColumn(s, ui, d, x, 145, 44);
      });
    }
    s.hints(...([pages > 1 ? ["tap", "more"] : null, ["hold", "ask again"]].filter(Boolean) as [string, string][]));
  } else {
    const pages = cardPages + textPages();
    s.header("Assistant", pages > 1 ? `${page + 1} / ${pages}` : "");
    const p = page - cardPages;
    lines.slice(p * LINES, p * LINES + LINES).forEach((l, i) => s.text(l, 40, 50 + i * 30, { level: 15 }));
    s.hints(...([pages > 1 ? ["tap", "more"] : null, ["hold", "ask again"]].filter(Boolean) as [string, string][]));
  }
  ui.show(s);
}

/** The answer on show: with the weather card if it looked at the weather. (Exported for tests.) */
export function answered(ui: UI, answer: string): void {
  card = cards.weather;
  cards.weather = null;
  lines = ui.wrap(answer || "(no answer)", WIDTH);
  side = [];
  restAfterSide = false;
  cardPages = 0;
  if (card?.days.length === 1) {
    side = ui.wrap(answer, 350);
    cardPages = 1;
    // Longer than beside the card: the rest on the next pages, full width.
    if (side.length > 4) { lines = ui.wrap(side.slice(4).join(" "), WIDTH); restAfterSide = true; side = side.slice(0, 4); } else lines = [];
  } else if (card?.days.length) {
    cardPages = Math.ceil(Math.min(card.days.length, 16) / 4);
  }
  page = 0;
  state = "answer";
  if (view) draw(ui);
}

async function ask(ui: UI, pcm: Int16Array): Promise<void> {
  const lack = missing("speech");
  if (lack) { state = "error"; error = lack; draw(ui); return; }
  if (pcm.length < 16000 * 0.3) {
    state = "error";
    error = pcm.length ? "Too short: hold the bar while you speak" : "No sound from the glasses' microphone";
    draw(ui);
    return;
  }
  state = "thinking";
  heard = "...";
  doing = "";
  draw(ui);
  try {
    // In the language the user speaks to it (settings): a recognizer that guesses among several
    // heard "ciao, puoi parlare italiano" as "ciao Pola italiano".
    const me = config().ai.me || "it";
    const t = await transcribe(pcm, me || undefined);
    heard = t.text;
    spoken = t.language || me || "";
    if (!heard) { state = "error"; error = "I heard nothing: hold the bar and speak"; draw(ui); return; }
    await think(ui, heard);
  } catch (e) {
    state = "error";
    error = (e as Error).message;
    if (view) draw(view);
  }
}

/** A question (heard, or typed on the phone): the answer on the glasses, and to the phone. */
async function think(ui: UI, question: string): Promise<void> {
  heard = question;
  state = "thinking";
  doing = "";
  draw(ui);
  // Always the language of the settings: not the one it was spoken in, nor the one asked for.
  const l = lang(config().ai.me || "it");
  spoken = l;
  try {
    toOpen = "";
    cards.weather = null;
    const apps = appNames.filter(n => n !== "Assistant");
    let answer = "";
    const done = await command(question, l, apps);
    if (done) {
      answer = done.answer;
      toOpen = done.open ?? "";
    } else {
      const lack = missing("chat");
      if (lack) { state = "error"; error = lack; draw(view ?? ui); return; }
      const turns: Turn[] = [...history.slice(-6), { role: "user", content: userTurn(question, l) }];
      const tools = toolsFor(question, assistantTools(apps));
      const progress = (tool: string) => { doing = DOING[tool] ?? doing; if (view) draw(view); };
      answer = cleanAnswer(await chat(systemPrompt(l, new Date(), tools.length > 0), turns, tools, progress));
      // Nothing worth showing (a scrap of a tool call): once more, without tools.
      if (!answer) answer = cleanAnswer(await chat(systemPrompt(l, new Date(), false), turns));
      // About something else (the weather to "why is the sky blue"): not shown.
      if (answer && offTopic(question, answer)) answer = "";
      // In another language (small models drift into English): put into the right one, or not shown.
      if (answer && notIn(answer, l)) {
        const from = languageOf(answer) ?? (l === "en" ? "it" : "en");
        answer = cleanAnswer(await translate(answer, l, l, from).then(t => t.text).catch(() => ""));
        if (notIn(answer, l)) answer = "";
      }
      if (!answer) answer = say(question.trim().split(/\s+/).length <= 2 ? "unclear" : "noAnswer", l);
    }
    history.push({ role: "user", content: question }, { role: "assistant", content: answer });
    history = history.slice(-12);
    answered(view ?? ui, answer);
    for (const k of assistantLink.heard) k({ question, answer });
    if (config().ai.speak && answer) platform().speak?.(answer, l).catch(() => {});
    if (toOpen) {
      // The answer first, then the app it spoke of.
      const name = toOpen;
      toOpen = "";
      setTimeout(() => ui.open(name), name === "Navigator" ? 1200 : 2500);
    }
  } catch (e) {
    state = "error";
    error = (e as Error).message;
    for (const k of assistantLink.heard) k({ question, answer: tr(error), error: true });
    if (view) draw(view);
  }
}

export default {
  name: "Assistant",
  talks: true,
  start(ui) {
    view = ui;
    appNames = ui.apps();
    // Typed on the phone: answered here, as if said.
    assistantLink.ask = text => {
      spoken = config().ai.me || "it"; // typed: in the app's language, as spoken
      void think(view ?? ui, text);
    };
    const typed = takeIntent("Assistant")?.ask;
    if (typeof typed === "string" && typed) assistantLink.ask(typed);
    else draw(ui);
  },
  input(gesture, ui) {
    if (gesture === "hold") {
      parts = [];
      loudness = 0;
      voice = 0;
      handsFree = false;
      heldAt = Date.now();
      state = "listening";
      draw(ui);
    } else if (gesture === "release" && state === "listening" && Date.now() - heldAt < 1000) {
      // Let go at once (the right bar held to open the assistant, then let go): it keeps
      // listening, the microphone on, until a tap.
      handsFree = true;
      ui.listen(true);
      draw(ui);
    } else if ((gesture === "release" && state === "listening" && !handsFree) || (gesture === "tap" && handsFree && state === "listening")) {
      if (handsFree) ui.listen(false);
      handsFree = false;
      state = "sending"; // the last pieces may still be on their way
      whenQuiet(() => heardAt, () => {
        const pcm = concat(parts);
        parts = [];
        ask(view ?? ui, pcm);
      });
    } else if (gesture === "tap" && state === "answer") {
      page = (page + 1) % Math.max(1, cardPages + textPages());
      turn = page ? 1 : -1;
      draw(ui);
    }
  },
  audio(pcm, ui) {
    if (state !== "listening" && state !== "sending") return;
    heardAt = Date.now();
    parts.push(pcm);
    // The voice bar, but not too often: every frame drawn is Bluetooth the speech also needs.
    // How loud, as the ear hears it (decibels): a voice moves the bars, the room's hum hardly.
    const rms = level(pcm) * 8000;
    const l = Math.max(0, Math.min(1, (20 * Math.log10(rms + 1) - 42) / 30));
    voice = Math.max(l, voice * 0.8); // up at once, down gently
    if (state === "listening" && Math.abs(voice - loudness) > 0.1 && heardAt - drawnAt > 250) {
      loudness = voice;
      drawnAt = heardAt;
      draw(ui);
    }
  },
  stop() {
    if (handsFree) view?.listen(false);
    view = null;
    assistantLink.ask = null;
    handsFree = false;
    if (state === "listening" || state === "sending") state = "idle";
  },
} satisfies App;
