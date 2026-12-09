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
import { navigation } from "./nav.ts";
import { drafted, skillTools } from "./skills.ts";
import { assistantTools, textOf, webSearch } from "./tools.ts";

/** How the web's results are put to the model: answer from them, say so when they do not say. */
const FACTS: Record<Lang, string> = {
  it: "Risultati dal web (rispondi da questi, in breve; se non dicono la risposta, dillo e non inventare):",
  en: "Web results (answer from these, briefly; if they don't say, say so and don't make it up):",
  es: "Resultados de la web (responde con ellos, en breve; si no lo dicen, dilo y no inventes):",
  fr: "Résultats du web (réponds d'après eux, brièvement ; s'ils ne le disent pas, dis-le sans inventer) :",
  de: "Ergebnisse aus dem Web (antworte daraus, kurz; wenn sie es nicht sagen, sag es und erfinde nichts):",
  pt: "Resultados da web (responde a partir deles, em breve; se não disserem, diz e não inventes):",
};
import { ascii, wrap } from "./ui.ts";
import type { App } from "./api.ts";
import { appName, isHelp, type Done } from "./jarvis.ts";
import { recall, remember, tagsFor } from "./memory.ts";
import { fromText, visualText, type Visual } from "./visual.ts";

/** What Juno does itself, whatever the apps (the apps add theirs: `juno.does`). */
const OWN: { en: string[] } & Partial<Record<Lang, string[]>> = {
  it: ["Rispondere a domande, cercando sul web e leggendo le pagine", "Dirle com'è un posto, un locale, un'azienda (prezzo in borsa, chi è)", "Preparare una mail (la apre solo se lei dice di sì)", "Controllare occhiali e app: «funziona tutto?»", "Cambiare la Home: widget, striscia in basso, grafico", "Ricordare: le risposte restano 30 giorni, «cosa le avevo chiesto su…?»", "Aprire qualsiasi app: «apri…»"],
  en: ["Answer questions, searching the web and reading the pages", "Tell you about a place, a restaurant, a company (its share price, who it is)", "Draft a mail (opened only when you say yes)", "Check the glasses and the app: \"is everything working?\"", "Change the Dashboard: widgets, the bottom strip, the chart", "Remember: answers are kept 30 days, \"what did I ask about…?\"", "Open any app: \"open…\""],
};
const HELP_INTRO: Record<Lang, string> = { it: "Ecco cosa posso fare:", en: "Here's what I can do:", es: "Esto es lo que puedo hacer:", fr: "Voici ce que je peux faire :", de: "Das kann ich:", pt: "Eis o que posso fazer:" };
const MEMORY = /^(?:cosa|che cosa|che) (?:ti|le) (?:ho|avevo) (?:chiesto|detto)(?: (?:su|di|riguardo|a proposito di) (.+))?|^cerca(?:mi)? nella (?:tua |sua )?memoria (.+)|^(?:what|which) did i ask(?: you)?(?: about (.+))?|^search (?:your )?memory (?:for )?(.+)/i;
const MEM_NONE: Record<Lang, string> = { it: "Non trovo niente nella memoria su {q}.", en: "Nothing in my memory about {q}.", es: "No encuentro nada en mi memoria sobre {q}.", fr: "Rien dans ma mémoire sur {q}.", de: "Nichts in meinem Gedächtnis zu {q}.", pt: "Não encontro nada na memória sobre {q}." };
const MEM_ONE: Record<Lang, string> = { it: "Ho trovato una domanda:", en: "I found one question:", es: "He encontrado una pregunta:", fr: "J'ai trouvé une question :", de: "Ich habe eine Frage gefunden:", pt: "Encontrei uma pergunta:" };
const MEM_FOUND: Record<Lang, string> = { it: "Ho trovato {n} domande:", en: "I found {n} questions:", es: "He encontrado {n} preguntas:", fr: "J'ai trouvé {n} questions :", de: "Ich habe {n} Fragen gefunden:", pt: "Encontrei {n} perguntas:" };

/** A pair of glasses Juno can talk through (glasses.ts). */
export interface JunoGlasses {
  readonly connected: boolean;
  readonly appNames: string[];
  /** The apps themselves: what each adds to Juno. */
  readonly modules?: App[];
  send(msg: Uint8Array): void;
  open(name: string): void;
}

type State = "idle" | "listening" | "sending" | "thinking" | "answer" | "error";
const STATE_CODE: Record<State, number> = { idle: 0, listening: 1, sending: 1, thinking: 2, answer: 3, error: 4 };
const WIDTH = 560, LINES = 3;

/**
 * What the model may use. Reading, always: the web, a page, the weather, the notes, a company, the
 * news on a topic. Doing, only when the words ask for exactly that (a reminder, an event, an app
 * opened); nothing that leaves the glasses (a mail, a message), nothing deleted, never on the
 * model's own initiative: those are Juno's own commands, said in words, and asked again before.
 */
const READ = ["web_search", "read_page", "get_weather", "list_notes", "search_notes", "read_note", "company_info", "news_about"];
const DO: [RegExp, string][] = [
  [/\b(ricordami|promemoria|remind me|reminder|recuérdame|rappelle-moi|erinnere mich|lembra-me)\b/i, "add_reminder"],
  [/\b(aggiungi|metti|segna|crea|add|put|create|schedule|añade|ajoute|füge|adiciona)\b.*\b(calendario|agenda|evento|appuntamento|calendar|event|meeting|calendrier|kalender|termin)\b/i, "add_event"],
  [/^(apri|aprimi|open|abre|ouvre|öffne|abra)\b/i, "open_app"],
];
function toolsFor(question: string, all: Tool[]): Tool[] {
  const want = new Set<string>(READ);
  for (const [re, name] of DO) if (re.test(question)) want.add(name);
  return all.filter(t => want.has(t.name));
}

/** A place asked about: a restaurant, a shop, its menu or hours. */
const PLACE = /\b(ristorante|locale|posto|bar|pizzeria|trattoria|osteria|sushi|negozio|pub|caffè|caffe|hotel|museo|mangiar\w*|cucin\w*|menu|menù|orari|aperto|chiude|apre|indirizzo|dove si trova|restaurant|place|shop|store|menu|opening hours|open now|where is|food|eat)\b/i;
/** The words around a place's name, dropped to find it on the maps. */
const STOP = /\b(che|cosa|cos'?|fanno|fa|da|di|del|della|dello|dei|al|alla|allo|ai|in|a|mangiare|mangia|si|mangiano|cucinano|cucina|servono|serve|quali|qual|sono|gli|le|la|il|lo|i|un|una|uno|orari|orario|apre|chiude|aperto|è|e|com'?|come|mi|dici|dimmi|sai|sa|questo|questa|quel|quello|posto|locale|ristorante|chiamato|chiamata|chiama|ce|c'?|what|do|does|they|serve|eat|food|at|the|in|is|of|place|called|restaurant|menu|menù|hours|open)\b/gi;

/** Small talk, sums, a word to translate: no web for those. */
const NO_WEB = /^(ciao|grazie|ok|si|sì|no|come stai|buongiorno|buonasera|hi|hello|thanks)\b|come si dice|how do you say|traduci|translate|quanto fa \d|what is \d|calcola|\d+\s*[-+*/x]\s*\d+/i;

/**
 * Before the model answers: what the web says (a search, and the first two pages read). A small
 * model on the phone rarely calls its tools; given the facts, it answers from them. A place, a
 * shop, a restaurant ("cosa fanno da mangiare da AJY a Milano"): found and read, not guessed.
 */
async function research(question: string): Promise<string> {
  // A place (a restaurant, a shop, "questo posto"): the phone's maps find it first (its name as
  // written, its address), then the web is asked about that name.
  let place = "";
  let query = question;
  if (PLACE.test(question) && platform().searchPlaces) {
    const name = question.toLowerCase().replace(STOP, " ").replace(/[?!.,"']/g, " ").replace(/\s+/g, " ").trim();
    const near = navigation.here;
    const hits = await platform().searchPlaces!(name || question, near).catch(() => []);
    if (hits.length) {
      place = hits.slice(0, 2).map(h => `${h.name}${h.detail ? `, ${h.detail}` : ""}`).join(" | ");
      query = `${hits[0].name} ${hits[0].detail?.split(",").slice(-1)[0] ?? ""} ${/mangi|menu|men[uù]|cucin|piatt|food|eat|dish/i.test(question) ? "menu" : ""}`.trim();
    }
  }
  const found = await webSearch(query).catch(() => []);
  if (!found.length) return place ? `Maps: ${place}` : "";
  const list = found.slice(0, 5).map((r, i) => `[${i + 1}] ${r.title}: ${r.snippet} (${r.url})`).join("\n");
  const read = async (url: string) => {
    if (/\.pdf($|\?)/i.test(url)) return "";
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 4500);
    try {
      const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (glyphOS Juno)" }, signal: ctl.signal });
      return r.ok ? textOf(await r.text()).slice(0, 1200) : "";
    } catch { return ""; } finally { clearTimeout(t); }
  };
  const pages = await Promise.all(found.slice(0, 2).map(r => read(r.url)));
  return (place ? `Maps: ${place}\n` : "") + list + pages.map((p, i) => (p ? `\n\n[${i + 1}] page: ${p}` : "")).join("");
}

/** A tool call written as text: `name {json}`, `{"name": …, "arguments": …}`, or in <tool_call> tags. */
export function textToolCall(text: string, tools: Tool[]): { tool: Tool; args: Record<string, any> } | null {
  const t = text.replace(/<\/?tool_call>/g, "").trim();
  const byName = /^`*([a-z_]+)`*\s*[:(]?\s*(\{[\s\S]*\})\s*\)?\s*$/i.exec(t);
  try {
    if (byName) {
      const tool = tools.find(x => x.name === byName[1]);
      if (tool) return { tool, args: JSON.parse(byName[2]) };
    }
    const json = /\{[\s\S]*\}/.exec(t)?.[0];
    if (json && /"name"\s*:/.test(json)) {
      const j = JSON.parse(json);
      const tool = tools.find(x => x.name === (j.name ?? j.function?.name));
      if (tool) {
        const a = j.arguments ?? j.parameters ?? j.function?.arguments ?? {};
        return { tool, args: typeof a === "string" ? JSON.parse(a) : a };
      }
    }
  } catch { /* not a call after all */ }
  return null;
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
  /** The microphone kept on after the bar was let go (hands free): who turns it off. */
  private mic: ((on: boolean) => void) | null = null;
  /** The Juno app on show on the glasses: it draws Juno itself, the panel stays away. */
  appOnShow = false;
  /** The last question and its answer (the Juno app shows them), and what it drew. */
  question = "";
  reply = "";
  visual: Visual | null = null;
  private changed = new Set<() => void>();
  /** Told whenever what Juno shows changes (the Juno app redraws). */
  onChange(fn: () => void): () => void { this.changed.add(fn); return () => this.changed.delete(fn); }
  /** The voice now, 0-1 (the app's bars). */
  get level(): number { return this.voice; }
  /** The answer's lines, as the panel pages them. */
  get answerPages(): string[][] { return this.pages; }
  get pageOnShow(): number { return this.page; }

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
        this.freeHands(on => g.send(Uint8Array.of(L2.MIC, on ? 1 : 0)));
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

  /** Listening with no bar held (the Juno app's tap): until a pause after speaking, or a tap. */
  listen(mic: (on: boolean) => void, g?: JunoGlasses): void {
    if (g) this.from = g;
    this.stopTimers();
    this.parts = [];
    this.voice = 0;
    this.sentVoice = -1;
    this.spoke = false;
    this.heldAt = Date.now();
    this.state = "listening";
    this.freeHands(mic);
    this.show();
  }

  /** Done listening, now (a tap): what was said, to be answered. */
  send(): void { if (this.state === "listening") this.finish(); }

  /** Stopped listening, nothing sent (a double tap). */
  cancel(): void {
    if (this.state !== "listening") return;
    this.stopListening();
    this.state = this.reply ? "answer" : "idle";
    this.show();
  }

  /** The next page of the answer: false when there is none. */
  nextPage(): boolean {
    if (this.state !== "answer" || this.page + 1 >= this.pages.length) return false;
    this.page++;
    this.show();
    this.hideLater();
    return true;
  }

  private freeHands(mic: (on: boolean) => void): void {
    this.handsFree = true;
    this.mic = mic;
    mic(true);
    this.quietTimer = setInterval(() => {
      const now = Date.now();
      if ((this.spoke && now - this.loudAt > 1400) || now - this.heldAt > 20_000) this.finish();
    }, 200);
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
    if (this.handsFree) this.mic?.(false);
    this.mic = null;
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

  /** The apps' modules (their part in Juno: api.ts JunoAbility). */
  private modules(): App[] {
    const g = this.from && this.from.connected ? this.from : [...this.glasses][0];
    return g?.modules ?? [];
  }

  /** "Cosa sai fare?": what Juno itself does, and what each app adds, a line each. */
  private help(l: Lang): Done {
    const pick = (x: { en: string[] } & Partial<Record<string, string[]>>) => x[l] ?? x.en;
    const items: string[] = [...pick(OWN)];
    for (const app of this.modules()) {
      if (!app.juno || app.name === "Juno") continue;
      const name = appName(app.name, l);
      const says = app.juno.say ? pick(app.juno.say).slice(0, 1).map(x => `«${x}»`).join(", ") : "";
      for (const d of pick(app.juno.does)) items.push(`${name}: ${d}${says ? ` (${says})` : ""}`);
    }
    return { answer: HELP_INTRO[l], visual: { kind: "list", items }, tags: ["aiuto"] };
  }

  /** An app's own commands (its `juno.handle`), before Juno's. */
  private async fromApps(question: string, l: Lang): Promise<Done | null> {
    for (const app of this.modules()) {
      const r = await app.juno?.handle?.(question, l).catch(() => null);
      if (r) return { answer: r.answer, visual: r.visual, tags: [...(r.tags ?? []), app.name.toLowerCase()], open: r.open ? app.name : undefined };
    }
    return null;
  }

  /** "Cosa le avevo chiesto su Nvidia?", "cerca nella memoria …": what it kept. */
  private async fromMemory(question: string, l: Lang): Promise<Done | null> {
    const m = MEMORY.exec(question.trim());
    if (!m) return null;
    const about = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? "").replace(/[?.!]+$/, "").trim();
    const found = (await recall(about)).filter(x => x.question !== question).slice(0, 6);
    if (!found.length) return { answer: MEM_NONE[l].replace("{q}", about || "—"), tags: ["memoria"] };
    const when = (t: number) => new Date(t).toLocaleString(l, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    return { answer: (found.length === 1 ? MEM_ONE[l] : MEM_FOUND[l]).replace("{n}", String(found.length)), visual: { kind: "list", items: found.map(x => `${when(x.at)} · ${x.question}`) }, tags: ["memoria"] };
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
    let visual: Visual | undefined;
    let tags: string[] = [];
    try {
      const apps = this.apps();
      let answer = "";
      drafted.link = null;
      // "Cosa sai fare?": everything, from what each app says it adds (api.ts, JunoAbility).
      // "Cosa le avevo chiesto su Nvidia?": its memory. Then the apps' own commands, then Juno's.
      const done = isHelp(question) ? this.help(l)
        : await this.fromMemory(question, l)
        ?? await this.fromApps(question, l)
        ?? await command(question, l, apps);
      if (done) {
        answer = done.answer;
        toOpen = done.open ?? "";
        link = done.link;
        visual = done.visual;
        tags = done.tags ?? [];
      } else {
        const lack = missing("chat");
        if (lack) throw new Error(lack);
        // The facts first, from the web: what the model answers from.
        let facts = "";
        if (!NO_WEB.test(question.trim()) && question.trim().split(/\s+/).length >= 3) {
          this.doing = "web_search";
          facts = await research(question);
        }
        const content = userTurn(question, l) + (facts ? `\n\n${FACTS[l]}\n${facts}` : "");
        const turns: Turn[] = [...this.history.slice(-6), { role: "user", content }];
        const open = (name: string) => { toOpen = name; };
        const tools = toolsFor(question, [...assistantTools(apps, open), ...skillTools(l)]);
        const progress = (tool: string) => { this.doing = tool; };
        const raw = await chat(systemPrompt(l, new Date(), tools.length > 0), turns, tools, progress);
        // A small model that writes the tool call as text ("web_search {"query": ...}") instead of
        // calling it: called here, and the model asked again with what it returned.
        const asked = textToolCall(raw, tools);
        if (asked) {
          this.doing = asked.tool.name;
          const result = await asked.tool.run(asked.args).catch(e => `Error: ${(e as Error).message}`);
          const facts: Turn = { role: "user", content: `${userTurn(question, l)}\n\n${String(result).slice(0, 3000)}` };
          answer = cleanAnswer(await chat(systemPrompt(l, new Date(), false), [...this.history.slice(-6), facts]));
        } else {
          // Numbered lines, a Markdown table: drawn, not said in a row.
          const got = fromText(raw);
          visual = got.visual;
          answer = cleanAnswer(got.text) || (visual ? " " : "");
        }
        if (facts) tags.push("web");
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
        if (!answer.trim() && !visual) answer = say(question.trim().split(/\s+/).length <= 2 ? "unclear" : "noAnswer", l);
        link = drafted.link ?? undefined;
      }
      if (mine !== this.asking) return;
      answer = answer.trim();
      this.question = question;
      this.reply = answer;
      this.visual = visual ?? null;
      const said = visual ? `${answer}\n${visualText(visual)}`.trim() : answer;
      this.history.push({ role: "user", content: question }, { role: "assistant", content: said });
      this.history = this.history.slice(-12);
      this.answer(answer, visual);
      for (const k of assistantLink.heard) k({ question, answer, link, visual });
      // Kept 30 days, with the time and tags: the phone shows it again, Juno finds it.
      void remember({ question, answer, visual, link, tags: tagsFor(question, [...tags, ...(toOpen ? [toOpen.toLowerCase()] : [])]) });
      // Something to see (a list, a table, a chart): the Juno app shows it, the panel cannot.
      if (visual && !this.appOnShow && !toOpen) {
        const g = this.target().find(x => x.appNames.includes("Juno"));
        g?.open("Juno");
      }
      if (config().ai.speak && said) platform().speak?.(said, l).catch(() => {});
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

  private answer(text: string, visual?: Visual): void {
    // On the panel: the words, then what was drawn as lines (a list item a line, never a row of commas).
    const lines = [...(text ? wrap(text, WIDTH, "text") : []), ...(visual ? visualText(visual).split("\n").flatMap(x => wrap(x, WIDTH, "text")) : [])];
    if (!lines.length) lines.push("...");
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
    if (this.appOnShow) return; // in the Juno app the answer stays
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

  private panelGone = true;

  /** Its panel, gone from the lenses (the Juno app opened: it shows it all). */
  quiet(): void {
    this.panelGone = false;
    this.show();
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
    for (const f of this.changed) { try { f(); } catch (e) { console.error(e); } }
    // The Juno app on show draws it all: no panel over it.
    const code = this.appOnShow ? 0 : STATE_CODE[this.state];
    const lines = code >= 3 ? (this.pages[this.page] ?? []) : [];
    const text = new TextEncoder().encode(lines.map(x => ascii(x).slice(0, 63)).join("\n"));
    const msg = new Uint8Array(5 + text.length);
    msg.set([L2.JUNO, code, Math.round(this.voice * 255), this.page, code >= 3 ? this.pages.length : 0]);
    msg.set(text, 5);
    if (code === 0 && this.panelGone) return; // already gone: not again at every change
    this.panelGone = code === 0;
    for (const g of this.target()) g.send(msg);
  }
}

/** The one Juno: every pair of glasses and the phone talk to it. */
export const juno = new Juno();
