// SPDX-License-Identifier: GPL-3.0-or-later
// The assistant. Hold the bar and speak; let go and it answers on the glasses. It can search the
// web, read a page, add to your notes, your calendar and your reminders, and start the Navigator.
// Who listens and who answers: the settings (ChatGPT, Claude, DeepSeek, a model at home, the phone's own).
// Tap: the next page of a long answer. Double tap: the carousel. It can say the answers too (settings).
import type { App, UI } from "../../runtime/src/api.ts";
import { chat, languageName, missing, transcribe, type Turn } from "../../runtime/src/ai.ts";
import { concat, level, whenQuiet } from "../../runtime/src/audio.ts";
import { config } from "../../runtime/src/config.ts";
import { navigation } from "../../runtime/src/nav.ts";
import { platform } from "../../runtime/src/platform.ts";
import { assistantTools } from "../../runtime/src/tools.ts";

const WIDTH = 560, LINES = 4;
type State = "idle" | "listening" | "sending" | "thinking" | "answer" | "error";
let state: State = "idle";
let heard = "";
let lines: string[] = [];
let page = 0;
let doing = "";
let loudness = 0;
let error = "";
let parts: Int16Array[] = [];
let history: Turn[] = [];
let view: UI | null = null;
let appNames: string[] = [];
let heardAt = 0;
let drawnAt = 0;

const DOING: Record<string, string> = {
  web_search: "Searching the web", read_page: "Reading", add_note: "Adding to your notes",
  add_event: "Adding to your calendar", add_reminder: "Setting a reminder", navigate_to: "Finding the way",
  get_weather: "Looking at the weather", open_app: "Opening it",
};

let spoken = "";
let toOpen = "";
function system(): string {
  const now = new Date();
  const apps = appNames.filter(n => n !== "Assistant");
  // Small models on the phone drift into English: say plainly which language to answer in.
  const lang = spoken ? `The user is speaking ${languageName(spoken)} now: answer in ${languageName(spoken)}. ` : "Answer in the language the user speaks. ";
  return `You are the user's personal assistant inside glyphOS, the user's own operating system for his ` +
    `Even Realities G1 smart glasses. He talks to you by holding the glasses' touch bar; your answer is read on ` +
    `the glasses' small display, so be brief: plain text, no markdown, at most about 50 words unless asked for more. ` +
    lang +
    `You can control the glasses: open their apps (${apps.join(", ")}) with open_app, after answering. ` +
    `When the user asks something an app shows (the weather, the way somewhere, notes, a timer), answer with the facts ` +
    `first (use get_weather for the weather), then open that app on the right view and say you are opening it. ` +
    `You can also search the web, read pages, add notes, calendar events and reminders, and start navigation. ` +
    `Now: ${now.toString()}.`;
}

function draw(ui: UI): void {
  const s = ui.screen();
  if (state === "idle") {
    s.header("Assistant", "");
    s.text("Hold the bar and ask", 320, 70, { center: true, level: 15 });
    s.text(history.length ? "it remembers this conversation" : "search, notes, calendar, the way somewhere", 320, 104, { center: true, level: 6, font: "small" });
    s.hints(["hold", "talk"], ["double", "carousel"]);
  } else if (state === "listening" || state === "sending") {
    s.header("Listening", "");
    // A bar that follows your voice.
    const w = Math.round(40 + loudness * 480);
    s.box(320 - w / 2, 94, w, 8, { fill: 14, radius: 4 });
    s.hints(["release", "send"]);
  } else if (state === "thinking") {
    s.header("Assistant", "");
    for (const [i, l] of ui.wrap(`"${heard}"`, WIDTH).slice(0, 2).entries()) s.text(l, 40, 52 + i * 28, { level: 7 });
    s.text(doing || "Thinking", 40, 128, { level: 15 });
    s.box(40, 160, 560, 2, { fill: 2 });
    s.box(40, 160, 560, 2, { fill: 12, clip: { x: ui.move(-120, 600, 1200), y: 156, width: 120, height: 8 } });
  } else if (state === "error") {
    s.header("Assistant", "");
    for (const [i, l] of ui.wrap(error, WIDTH).slice(0, 4).entries()) s.text(l, 40, 56 + i * 28, { level: 12 });
    s.hints(["hold", "try again"]);
  } else {
    const pages = Math.max(1, Math.ceil(lines.length / LINES));
    s.header("Assistant", pages > 1 ? `${page + 1} / ${pages}` : "");
    lines.slice(page * LINES, page * LINES + LINES).forEach((l, i) => s.text(l, 40, 50 + i * 30, { level: 15 }));
    s.hints(...([pages > 1 ? ["tap", "more"] : null, ["hold", "ask again"], ["double", "carousel"]].filter(Boolean) as [string, string][]));
  }
  ui.show(s);
}

async function ask(ui: UI, pcm: Int16Array): Promise<void> {
  const lack = missing("speech") ?? missing("chat");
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
    const t = await transcribe(pcm);
    heard = t.text;
    if (t.language) spoken = t.language;
    if (!heard) { state = "error"; error = "I heard nothing: hold the bar and speak"; draw(ui); return; }
    draw(ui);
    history.push({ role: "user", content: heard });
    toOpen = "";
    const answer = await chat(system(), history.slice(-10), assistantTools(appNames.filter(n => n !== "Assistant"), name => (toOpen = name)), tool => {
      doing = DOING[tool] ?? tool;
      if (view) draw(view);
    });
    history.push({ role: "assistant", content: answer });
    lines = ui.wrap(answer || "(no answer)", WIDTH);
    page = 0;
    state = "answer";
    if (config().ai.speak && answer) platform().speak?.(answer, t.language).catch(() => {});
    if (navigation.state.active && doing === DOING.navigate_to) ui.open("Navigator");
    else if (toOpen) {
      // The answer first, then the app it spoke of.
      const name = toOpen;
      toOpen = "";
      setTimeout(() => ui.open(name), 3500);
    }
  } catch (e) {
    state = "error";
    error = (e as Error).message;
  }
  if (view) draw(view);
}

export default {
  name: "Assistant",
  talks: true,
  start(ui) {
    view = ui;
    appNames = ui.apps();
    draw(ui);
  },
  input(gesture, ui) {
    if (gesture === "hold") {
      parts = [];
      loudness = 0;
      state = "listening";
      draw(ui);
    } else if (gesture === "release" && state === "listening") {
      state = "sending"; // the last pieces may still be on their way
      whenQuiet(() => heardAt, () => {
        const pcm = concat(parts);
        parts = [];
        ask(view ?? ui, pcm);
      });
    } else if (gesture === "tap" && state === "answer") {
      page = (page + 1) % Math.max(1, Math.ceil(lines.length / LINES));
      draw(ui);
    }
  },
  audio(pcm, ui) {
    if (state !== "listening" && state !== "sending") return;
    heardAt = Date.now();
    parts.push(pcm);
    // The voice bar, but not too often: every frame drawn is Bluetooth the speech also needs.
    const l = level(pcm);
    if (state === "listening" && Math.abs(l - loudness) > 0.08 && heardAt - drawnAt > 300) {
      loudness = l;
      drawnAt = heardAt;
      draw(ui);
    }
  },
  stop() {
    view = null;
    if (state === "listening" || state === "sending") state = "idle";
  },
} satisfies App;
