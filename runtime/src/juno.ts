// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Juno: glyphOS's own assistant, over whatever is on show. Not an app among the others: the right
 * touch bar held anywhere (the Dashboard, a page, an app) and it listens; let go and it answers in
 * a panel along the bottom of the lenses (drawn by the glasses: L2_JUNO), then goes. A tap turns
 * the pages of a long answer, a double tap sends it away.
 *
 * It runs glyphOS: the apps, the timer, notes and mails, the way somewhere, the stocks it follows,
 * the news feeds, the Dashboard's widgets, the weather's city (jarvis.ts and skills.ts, by the
 * words); a model for the rest, with the web, the notes, the calendar and the same skills as tools.
 * Typed on the phone (its Juno page), it answers there and on the glasses.
 */
import { chat, missing, transcribe, translate, type Tool, type Turn } from "./ai.ts";
import { concat, level, whenQuiet } from "./audio.ts";
import { config } from "./config.ts";
import { assistantLink } from "./intent.ts";
import { cleanAnswer, command, lang, languageOf, notIn, offTopic, say, systemPrompt, userTurn, type Lang } from "./jarvis.ts";
import { L2 } from "./link.ts";
import { tr } from "./lang.ts";
import { platform } from "./platform.ts";
import { drafted, skillTools } from "./skills.ts";
import { assistantTools } from "./tools.ts";
import { ascii, wrap } from "./ui.ts";

/** A pair of glasses Juno can talk through (glasses.ts). */
export interface JunoGlasses {
  readonly connected: boolean;
  readonly appNames: string[];
  send(msg: Uint8Array): void;
  open(name: string): void;
}

type State = "idle" | "listening" | "sending" | "thinking" | "answer" | "error";
const STATE_CODE: Record<State, number> = { idle: 0, listening: 1, sending: 1, thinking: 2, answer: 3, error: 4 };
const WIDTH = 560, LINES = 3;

/** What the model may use, from the question's words: the web always, the rest when it is about it. */
const TOOL_WORDS: [RegExp, string[]][] = [
  [/\b(not[ae]|appunt|notes?|notiz|notas?)\b/i, ["list_notes", "search_notes", "read_note", "create_note"]],
  [/calendar|evento|appuntament|riunion|agenda|meeting|event|cita\b|rendez|termin/i, ["add_event"]],
  [/promemoria|ricordami|reminder|remind me|recuérdame|rappelle|erinnere|lembra/i, ["add_reminder"]],
  [/borsa|azion|titol|stock|share|bolsa|bourse|aktie|ações|aziend|società|company|empresa|entreprise|firma/i, ["add_stock", "remove_stock", "company_info"]],
  [/notizi|news|feed|rss|noticia|actualit|nachricht|notícia|giornal/i, ["add_news_feed", "remove_news_feed", "news_about"]],
  [/dashboard|home|widget|schermata|grafico|chart/i, ["dashboard_widget"]],
  [/mail|email|e-mail|posta|correo|courriel/i, ["draft_email"]],
  [/meteo|weather|tempo|tiempo|météo|wetter/i, ["get_weather"]],
  [/timer|minuti|minutes|sveglia/i, ["start_timer"]],
  [/apri|open|mostra|show|abre|ouvre|öffne/i, ["open_app"]],
];
function toolsFor(question: string, all: Tool[]): Tool[] {
  const want = new Set<string>(["web_search", "read_page"]);
  for (const [re, names] of TOOL_WORDS) if (re.test(question)) for (const n of names) want.add(n);
  return all.filter(t => want.has(t.name));
}

class Juno {
  state: State = "idle";
  /** What it is doing, as the phone shows it ("Searching the web"). */
  doing = "";
  private glasses = new Set<JunoGlasses>();
  /** The pair that asked (its microphone, its apps): the answer goes there. */
  private from: JunoGlasses | null = null;
  private parts: Int16Array[] = [];
  private heardAt = 0;
  private heldAt = 0;
  private loudAt = 0;
  private spoke = false;
  private handsFree = false;
  private voice = 0;
  private sentVoice = -1;
  private voiceAt = 0;
  private pages: string[][] = [];
  private page = 0;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private quietTimer: ReturnType<typeof setInterval> | null = null;
  private history: Turn[] = [];
  private asking = 0; // the newest question: an older answer coming late is not shown

  constructor() {
    // Typed on the phone: answered as if said.
    assistantLink.ask = text => void this.think(text);
  }

  attach(g: JunoGlasses): void { this.glasses.add(g); }
  detach(g: JunoGlasses): void { this.glasses.delete(g); if (this.from === g) this.from = null; }

  /** From the glasses (L2_INPUT): 6 the right bar held, 7 let go, 8 a tap on the panel, 9 a double tap. */
  input(code: number, g: JunoGlasses): void {
    if (code === 6) {
      this.from = g;
      this.stopTimers();
      this.parts = [];
      this.voice = 0;
      this.sentVoice = -1;
      this.spoke = false;
      this.handsFree = false;
      this.heldAt = Date.now();
      this.state = "listening";
      this.show();
    } else if (code === 7) {
      if (this.state !== "listening") return;
      if (Date.now() - this.heldAt < 700) {
        // Let go at once: it keeps listening, hands free, until a tap or a pause after speaking.
        this.handsFree = true;
        g.send(Uint8Array.of(L2.MIC, 1));
        this.quietTimer = setInterval(() => {
          const now = Date.now();
          if ((this.spoke && now - this.loudAt > 1400) || now - this.heldAt > 20_000) this.finish();
        }, 200);
      } else this.finish();
    } else if (code === 8) {
      if (this.state === "listening" && this.handsFree) this.finish();
      else if (this.state === "answer" && this.page + 1 < this.pages.length) { this.page++; this.show(); this.hideLater(); }
      else if (this.state === "answer" || this.state === "error") this.hide();
    } else if (code === 9) {
      if (this.state === "listening" && this.handsFree) { this.stopListening(); this.hide(); }
      else if (this.state !== "thinking" && this.state !== "sending") this.hide();
    }
  }

  /** The microphone, while it listens (L2_AUDIO). */
  audio(pcm: Int16Array): boolean {
    if (this.state !== "listening" && this.state !== "sending") return false;
    const now = Date.now();
    this.heardAt = now;
    this.parts.push(pcm);
    // How loud, as the ear hears it (decibels): a voice moves the bars, the room's hum hardly.
    const rms = level(pcm) * 8000;
    const l = Math.max(0, Math.min(1, (20 * Math.log10(rms + 1) - 42) / 30));
    if (l > 0.3) { this.loudAt = now; this.spoke = true; }
    this.voice = Math.max(l, this.voice * 0.8);
    if (this.state === "listening" && Math.abs(this.voice - this.sentVoice) > 0.08 && now - this.voiceAt > 150) {
      this.sentVoice = this.voice;
      this.voiceAt = now;
      this.show();
    }
    return true;
  }

  get listening(): boolean { return this.state === "listening" || this.state === "sending"; }

  private stopListening(): void {
    if (this.quietTimer) clearInterval(this.quietTimer);
    this.quietTimer = null;
    if (this.handsFree) this.from?.send(Uint8Array.of(L2.MIC, 0));
    this.handsFree = false;
  }

  private finish(): void {
    if (this.state !== "listening") return;
    this.stopListening();
    this.state = "sending"; // the last pieces may still be on their way
    whenQuiet(() => this.heardAt, () => {
      const pcm = concat(this.parts);
      this.parts = [];
      void this.heard(pcm);
    });
  }

  private async heard(pcm: Int16Array): Promise<void> {
    const l = this.lang();
    const lack = missing("speech");
    if (lack) return this.fail(lack);
    if (pcm.length < 16000 * 0.3) return this.fail(pcm.length ? "Too short: hold the bar while you speak" : "No sound from the glasses' microphone");
    this.state = "thinking";
    this.doing = "";
    this.show();
    try {
      const t = await transcribe(pcm, config().ai.me || "it");
      if (!t.text) return this.fail(t.error ? `${tr("Speech not recognized")}: ${t.error}` : "I heard nothing: hold the bar and speak");
      await this.think(t.text);
    } catch (e) {
      this.fail((e as Error).message);
    }
    void l;
  }

  private lang(): Lang {
    return lang(config().ai.me || "it");
  }

  private apps(): string[] {
    const g = this.from && this.from.connected ? this.from : [...this.glasses].find(x => x.connected);
    return (g?.appNames ?? []).filter(n => n !== "Assistant");
  }

  /** A question, said or typed: the answer on the glasses, and to the phone. */
  async think(question: string): Promise<void> {
    const mine = ++this.asking;
    const l = this.lang();
    this.stopTimers();
    this.state = "thinking";
    this.doing = "";
    this.show();
    let toOpen = "";
    let link: { label: string; url: string } | undefined;
    try {
      const apps = this.apps();
      let answer = "";
      drafted.link = null;
      const done = await command(question, l, apps);
      if (done) {
        answer = done.answer;
        toOpen = done.open ?? "";
        link = done.link;
      } else {
        const lack = missing("chat");
        if (lack) throw new Error(lack);
        const turns: Turn[] = [...this.history.slice(-6), { role: "user", content: userTurn(question, l) }];
        const open = (name: string) => { toOpen = name; };
        const tools = toolsFor(question, [...assistantTools(apps, open), ...skillTools(l)]);
        const progress = (tool: string) => { this.doing = tool; };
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
        link = drafted.link ?? undefined;
      }
      if (mine !== this.asking) return;
      this.history.push({ role: "user", content: question }, { role: "assistant", content: answer });
      this.history = this.history.slice(-12);
      this.answer(answer);
      for (const k of assistantLink.heard) k({ question, answer, link });
      if (config().ai.speak && answer) platform().speak?.(answer, l).catch(() => {});
      if (toOpen) {
        // The answer first, then the app it spoke of.
        const name = toOpen;
        setTimeout(() => this.target().forEach(g => g.open(name)), name === "Navigator" ? 1200 : 2500);
      }
    } catch (e) {
      if (mine !== this.asking) return;
      const msg = (e as Error).message;
      this.fail(msg);
      for (const k of assistantLink.heard) k({ question, answer: tr(msg), error: true });
    }
  }

  private answer(text: string): void {
    const lines = wrap(text || "...", WIDTH, "text");
    this.pages = [];
    for (let i = 0; i < lines.length; i += LINES) this.pages.push(lines.slice(i, i + LINES));
    this.page = 0;
    this.state = "answer";
    this.show();
    this.hideLater();
  }

  private fail(message: string): void {
    this.stopListening();
    this.pages = [wrap(message, WIDTH, "text").slice(0, LINES)];
    this.page = 0;
    this.state = "error";
    this.show();
    this.hideLater(6000);
  }

  /** Away after a while: long enough to read the page; the next page comes by itself. */
  private hideLater(ms?: number): void {
    if (this.hideTimer) clearTimeout(this.hideTimer);
    const chars = (this.pages[this.page] ?? []).join(" ").length;
    this.hideTimer = setTimeout(() => {
      if (this.state === "answer" && this.page + 1 < this.pages.length) { this.page++; this.show(); this.hideLater(); }
      else this.hide();
    }, ms ?? Math.min(25_000, 5000 + chars * 70));
  }

  private stopTimers(): void {
    if (this.hideTimer) clearTimeout(this.hideTimer);
    this.hideTimer = null;
    this.stopListening();
  }

  hide(): void {
    this.stopTimers();
    this.state = "idle";
    this.pages = [];
    this.show();
  }

  private target(): JunoGlasses[] {
    if (this.from?.connected) return [this.from];
    return [...this.glasses].filter(g => g.connected);
  }

  /** The panel on the lenses: its state, the voice, the page on show. */
  private show(): void {
    const code = STATE_CODE[this.state];
    const lines = code >= 3 ? (this.pages[this.page] ?? []) : [];
    const text = new TextEncoder().encode(lines.map(x => ascii(x).slice(0, 63)).join("\n"));
    const msg = new Uint8Array(5 + text.length);
    msg.set([L2.JUNO, code, Math.round(this.voice * 255), this.page, code >= 3 ? this.pages.length : 0]);
    msg.set(text, 5);
    for (const g of this.target()) g.send(msg);
  }
}

/** The one Juno: every pair of glasses and the phone talk to it. */
export const juno = new Juno();
