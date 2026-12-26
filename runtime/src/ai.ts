// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Speech to text, and a language model that can use tools. Local only: the phone's own models,
 * or a server of the user's on their own network (Ollama, LM Studio, a Whisper server: anything
 * that speaks OpenAI's API). No online service, no keys. Plain fetch: it runs on a computer and
 * in the phone app.
 */
import { wav } from "./audio.ts";
import { config, type AiConfig } from "./config.ts";
import { platform } from "./platform.ts";

const DEFAULT_MODEL: Record<AiConfig["chat"]["provider"], string> = { local: "qwen2.5", device: "" };

const ai = () => config().ai;

/**
 * The phone's own answering model (Gemma 3, …): downloaded or not, as the app last saw it
 * (setDeviceModel). Not downloaded, Juno says so at once, everywhere, instead of failing.
 */
let deviceModel: { ready: boolean; name?: string } | null = null;
export function setDeviceModel(m: { ready: boolean; name?: string }): void { deviceModel = m; }

/**
 * Whisper on the phone (glyphOS's own recognizer, the only one): not downloaded, downloaded and
 * being loaded (a minute or two the very first time), or ready; null until known.
 */
let whisperOnPhone: "none" | "preparing" | "ready" | null = null;
let readyBy = 0; // when it should be loaded: the last load's length, counted from its start
let loadingSince = 0;
/** What the phone is doing with it: "" loading it, "ane" the one-off compiling for the chip. */
let whisperStage = "";
export function whisperDoing(): string { return whisperStage; }
export function setWhisper(state: "none" | "preparing" | "ready", seconds = 0, expected = 45, stage = ""): void {
  const by = Date.now() + (expected - seconds) * 1000;
  // Loading still: the countdown kept (an extended one not moved back), unless it moved on to
  // something else (loading it, then compiling it for the chip): then the new one's own time.
  const same = whisperOnPhone === "preparing" && whisperStage === stage;
  readyBy = state !== "preparing" ? 0 : same ? Math.max(readyBy, by) : by;
  whisperOnPhone = state;
  whisperStage = state === "preparing" ? stage : "";
  loadingSince = state === "preparing" ? Date.now() - seconds * 1000 : 0;
}
/** Seconds since Whisper began loading (the count, once the countdown is over and it still loads). */
export function whisperFor(): number { return loadingSince ? Math.round((Date.now() - loadingSince) / 1000) : 0; }
/** Seconds left until Whisper is loaded (a countdown; 0: any moment now); null when not loading. */
export function whisperLeft(): number | null {
  if (whisperOnPhone !== "preparing") return null;
  // Longer than the last time: a new countdown, a quarter of the time so far (at least 5 s).
  return Math.max(0, Math.round((readyBy - Date.now()) / 1000));
}
export const hasWhisper = (): boolean => whisperOnPhone === "ready" || whisperOnPhone === "preparing";

/** What the settings lack, said for a person; null when it can run. */
export function missing(kind: "chat" | "speech"): string | null {
  if (kind === "speech" && scripted.length) return null; // the simulator, told what it will hear
  const c = kind === "chat" ? ai().chat : ai().speech;
  if (c.provider === "device") {
    const has = kind === "chat" ? platform().deviceChat : platform().deviceTranscribe;
    if (!has) return "This device has no model of its own: pick another in the settings";
    if (kind === "speech" && whisperOnPhone === "preparing") {
      // No seconds: every figure given was wrong ("35 s", then "3 min 9 s", then counting up). What
      // it is doing, said once, and that Juno says when it can hear.
      const loading: Record<string, string> = {
        it: "Non posso ancora ascoltare: sto caricando la trascrizione sul telefono. Glielo dico io appena sono pronto",
        en: "I can't hear you yet: I'm loading the transcription on the phone. I'll tell you as soon as I'm ready",
        es: "Aún no puedo oírle: estoy cargando la transcripción en el teléfono. Le aviso en cuanto esté listo",
        fr: "Je ne peux pas encore vous entendre : je charge la transcription sur le téléphone. Je vous préviens dès que je suis prêt",
        de: "Ich kann Sie noch nicht hören: Ich lade die Transkription auf dem Telefon. Ich sage Bescheid, sobald ich bereit bin",
        pt: "Ainda não o posso ouvir: estou a carregar a transcrição no telefone. Aviso assim que estiver pronto",
      };
      const chip: Record<string, string> = {
        it: "Non posso ancora ascoltare: sto adattando la trascrizione al chip del telefono, succede una volta sola dopo un aggiornamento. Glielo dico io appena sono pronto",
        en: "I can't hear you yet: I'm fitting the transcription to the phone's chip, once only after an update. I'll tell you as soon as I'm ready",
        es: "Aún no puedo oírle: estoy adaptando la transcripción al chip del teléfono, una sola vez tras una actualización. Le aviso en cuanto esté listo",
        fr: "Je ne peux pas encore vous entendre : j'adapte la transcription à la puce du téléphone, une seule fois après une mise à jour. Je vous préviens dès que je suis prêt",
        de: "Ich kann Sie noch nicht hören: Ich passe die Transkription an den Chip des Telefons an, nur einmal nach einem Update. Ich sage Bescheid, sobald ich bereit bin",
        pt: "Ainda não o posso ouvir: estou a adaptar a transcrição ao chip do telefone, uma só vez depois de uma atualização. Aviso assim que estiver pronto",
      };
      const me = ai().me || "it";
      return (whisperStage === "ane" ? chip : loading)[me] ?? (whisperStage === "ane" ? chip : loading).en;
    }
    if (kind === "speech" && whisperOnPhone === "none") {
      const said: Record<string, string> = {
        it: "Whisper non è ancora scaricato sul telefono: lo scarichi in Impostazioni → Risorse di Juno → Modello di trascrizione",
        es: "Whisper aún no está descargado en el teléfono: descárguelo en Ajustes → Recursos de Juno → Modelo de transcripción",
        fr: "Whisper n'est pas encore téléchargé sur le téléphone : téléchargez-le dans Réglages → Ressources de Juno → Modèle de transcription",
        de: "Whisper ist noch nicht auf dem Telefon: in Einstellungen → Junos Ressourcen → Transkriptionsmodell laden",
        pt: "O Whisper ainda não foi descarregado no telefone: descarregue-o em Ajustes → Recursos da Juno → Modelo de transcrição",
      };
      return said[ai().me || "it"] ?? "Whisper is not downloaded yet on the phone: download it in Settings → Juno's resources → Transcription model";
    }
    if (kind === "chat" && deviceModel && !deviceModel.ready) {
      const n = deviceModel.name ? ` (${deviceModel.name})` : "";
      const said: Record<string, string> = {
        it: `Il modello per rispondere${n} non è ancora scaricato sul telefono: lo scarichi in Impostazioni → Risorse di Juno → Modello di intelligenza artificiale`,
        es: `El modelo para responder${n} aún no está descargado en el teléfono: descárguelo en Ajustes → Recursos de Juno → Modelo de inteligencia artificial`,
        fr: `Le modèle de réponse${n} n'est pas encore téléchargé sur le téléphone : téléchargez-le dans Réglages → Ressources de Juno → Modèle d'intelligence artificielle`,
        de: `Das Antwortmodell${n} ist noch nicht auf dem Telefon: in Einstellungen → Junos Ressourcen → KI-Modell herunterladen`,
        pt: `O modelo de resposta${n} ainda não foi descarregado no telefone: descarregue-o em Ajustes → Recursos da Juno → Modelo de inteligência artificial`,
      };
      return said[ai().me || "it"] ?? `The answering model${n} is not downloaded yet on the phone: download it in Settings → Juno's resources → AI model`;
    }
    return null;
  }
  return c.url ? null : "Set the address of your server in the settings";
}

// ── speech ───────────────────────────────────────────────────────────────────

/** error: why nothing was heard, when the recognizer failed (not when nothing was said). */
export interface Transcript { text: string; language?: string; error?: string }

/** The language an app hears (Translate, Captions): the one set for it, or undefined for any. */
export function hearing(app: "translate" | "captions"): string | undefined {
  const l = config().ai.hearFor?.[app];
  // Unset or "auto": whichever language is spoken (every one glyphOS speaks, the user's first).
  return l && l !== "auto" ? l : undefined;
}

/**
 * What Whisper writes when nobody spoke: on silence and noise it makes up the lines its training
 * videos ended with ("Grazie.", "Thanks for watching", "Sottotitoli a cura di..."). A transcript
 * that is only one of those is nothing heard: Juno answered "Grazie, signore" to a bar touched
 * by mistake.
 */
const PHANTOM = /^(?:grazie(?: a tutti| mille| per (?:la visione|l'attenzione|aver guardato(?: il video)?))?|sottotitoli (?:a cura di|creati da|e revisione).*|thank you(?: (?:very much|for watching|so much))?|thanks(?: for watching)?|you|bye(?:[- ]bye)?|gracias(?: por ver(?: el video)?)?|subt[ií]tulos .*|merci(?: beaucoup| d'avoir regard[ée].*)?|sous-titres .*|vielen dank(?: f[üu]rs zuschauen)?|danke(?: sch[öo]n)?|untertitel .*|obrigad[oa](?: por assistir)?|legendas .*)$/i;
const heardNothing = (text: string) => PHANTOM.test(text.replace(/[.!?…,\s]+$/u, "").trim());

/**
 * The simulator has no microphone: what it will "hear" next, written instead (on a computer,
 * POST /say; runtime/src/node-notify.ts). Each sound that comes in takes the next one.
 */
const scripted: Transcript[] = [];
export function hearNext(text: string, language?: string): void {
  scripted.push({ text, language });
}

export async function transcribe(pcm: Int16Array, language?: string, quick = false): Promise<Transcript> {
  if (scripted.length) return quick ? { text: "" } : scripted.shift()!; // a preview takes nothing of the script
  const t = await transcribeRaw(pcm, language, quick);
  return heardNothing(t.text) ? { ...t, text: "" } : t;
}

async function transcribeRaw(pcm: Int16Array, language?: string, quick = false): Promise<Transcript> {
  const s = ai().speech;
  if (s.provider === "device") {
    const lang = language ?? s.language ?? "auto";
    const r = await platform().deviceTranscribe!(wav(pcm), lang, quick);
    return { text: r.text.trim(), language: r.language || (lang === "auto" || lang.startsWith("any:") ? undefined : lang.slice(0, 2)), error: r.error };
  }
  const base = s.url!.replace(/\/$/, "");
  const model = s.model || "Systran/faster-whisper-small";
  const form = new FormData();
  form.append("file", new Blob([wav(pcm)], { type: "audio/wav" }), "speech.wav");
  form.append("model", model);
  // Whisper models say which language they heard; the newer ones only the text.
  const verbose = /whisper/i.test(model);
  form.append("response_format", verbose ? "verbose_json" : "json");
  if (language && !language.startsWith("any:") && language !== "auto") form.append("language", language);
  const r = await reach(`${base}/audio/transcriptions`, {
    method: "POST",
    ...(s.key ? { headers: { Authorization: `Bearer ${s.key}` } } : {}), // a home server may ask for one
    body: form,
  });
  if (!r.ok) throw new Error(`speech: ${r.status} ${(await r.text()).slice(0, 120)}`);
  const j = (await r.json()) as { text?: string; language?: string };
  // whisper.cpp marks silence and noise: [BLANK_AUDIO], (music)...
  const text = (j.text ?? "").replace(/\[[A-Z_ ]+\]|\((?:music|silence|noise)[^)]*\)/gi, "").trim();
  return { text, language: j.language ? languageCode(j.language) : undefined };
}

/** fetch, saying plainly when the server is not there (a local one not started). */
async function reach(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    const host = new URL(url).host;
    throw new Error(/127\.0\.0\.1|localhost/.test(host)
      ? `Nothing answers at ${host}: run scripts/local-ai.sh start`
      : `Can't reach ${host}`);
  }
}

/** Whisper says "italian": "it". */
function languageCode(l: string): string {
  const names: Record<string, string> = {
    italian: "it", english: "en", french: "fr", german: "de", spanish: "es", portuguese: "pt",
    chinese: "zh", japanese: "ja", korean: "ko", russian: "ru", arabic: "ar", dutch: "nl",
    polish: "pl", turkish: "tr", ukrainian: "uk", romanian: "ro", greek: "el", hindi: "hi",
  };
  return names[l.toLowerCase()] ?? l.slice(0, 2).toLowerCase();
}

// ── chat ─────────────────────────────────────────────────────────────────────

export interface Tool {
  name: string;
  description: string;
  /** JSON Schema of the arguments. */
  parameters: Record<string, unknown>;
  run(args: Record<string, any>): Promise<string>;
}

export type Turn = { role: "user" | "assistant"; content: string };

/**
 * An answer to `turns`, using `tools` as the model asks (a few rounds at
 * most). `progress` hears what is going on ("Searching the web...").
 */
/**
 * How much thinking a request needs: "quick" (a greeting, a short command, a simple fact) or
 * "deep" (a why, an explanation, a comparison, something to write, several things at once, a
 * long request). On the phone, "Automatic" answers the first with the small model (much quicker)
 * and the second with the larger one.
 */
export type Effort = "quick" | "deep";
const DEEP = /\b(perch[eé]|come mai|spiega\w*|spiegami|confronta\w*|differenz\w*|analizz\w*|riassum\w*|scrivi\w*|scrivere|mail|email|lettera|piano|pianifica\w*|organizza\w*|consigli\w*|conviene|meglio|valuta\w*|calcola\w*|traduci\w*|e poi|e anche|dopo|prima di|se |why|explain\w*|compare|difference|analy[sz]e|summari[sz]e|write|draft|plan|recommend\w*|should i|better|calculate|translate|and then|and also|if |por qu[eé]|explica\w*|compara\w*|pourquoi|explique\w*|compare\w*|warum|erklär\w*|vergleich\w*|porqu[eê]|explica\w*)/i;
/**
 * Something to do (open, put, add, set, remember, search) or data to fetch (the weather, the stocks,
 * the news): tools, which the small model does not call well ("apri la borsa" → "Dov'è la borsa?").
 * Those go to the larger one; the small one keeps greetings, small talk and simple facts.
 */
const ACTS = /\b(modific\w*|abbass\w*|alz\w*|accendi|spegni|apri\w*|chiudi|metti\w*|togli\w*|aggiungi\w*|rimuovi|sostituisci|cambia\w*|imposta\w*|ricorda\w*|segna\w*|cerca\w*|trova\w*|mostra\w*|fammi|portami|naviga\w*|avvia|ferma|timer|sveglia|nota|note|mail|meteo|tempo fa|piove|borsa|titol\w*|azion\w*|notizie|notifiche|dashboard|home|calendario|promemoria|traduci|trascrivi|open|close|put|remove|add|replace|change|set|remember|search|find|show|take me|navigate|start|stop|weather|rain|stocks?|news|notifications|calendar|remind|abre|pon|quita|añade|ouvre|mets|ajoute|öffne|setze|füge|abra|põe|adiciona)\b/i;
/** Something to draw (a recipe, a table, a chart, a ranking): show_card, which the larger model fills well. */
const DRAWN = /\b(ricett\w*|ingredienti|tabell\w*|grafic\w*|classifica|elenc\w*|lista|passaggi|confronto|top \d+|recipes?|ingredients|tables?|charts?|graphs?|ranking|list|steps|receta\w*|tablas?|gr[aá]fic\w*|lista|recett\w*|tableau\w*|graphique\w*|liste|rezept\w*|tabelle\w*|diagramm\w*|receit\w*|tabela\w*)\b/i;
export function effortOf(question: string): Effort {
  const words = question.trim().split(/\s+/).length;
  return words > 14 || DEEP.test(question) || ACTS.test(question) || DRAWN.test(question) ? "deep" : "quick";
}

export async function chat(system: string, turns: Turn[], tools: Tool[] = [], progress?: (s: string) => void, onText?: (t: string) => void, effort: Effort = "deep"): Promise<string> {
  const c = ai().chat;
  if (c.provider === "device") return onDevice(system, turns, tools, progress, onText, effort);
  return server(c, system, turns, tools, progress);
}

/** A model on the user's own network, by OpenAI's API (Ollama, LM Studio, llama.cpp's server). */
async function server(c: AiConfig["chat"], system: string, turns: Turn[], tools: Tool[], progress?: (s: string) => void): Promise<string> {
  const base = c.url!.replace(/\/$/, "");
  const messages: any[] = [{ role: "system", content: system }, ...turns];
  for (let round = 0; round < 5; round++) {
    const r = await reach(`${base}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(c.key ? { Authorization: `Bearer ${c.key}` } : {}), // a home server may ask for one
      },
      body: JSON.stringify({
        model: c.model || DEFAULT_MODEL[c.provider],
        messages,
        ...(tools.length ? {
          tools: tools.map(t => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })),
        } : {}),
      }),
    });
    if (!r.ok) throw new Error(`${c.provider}: ${r.status} ${(await r.text()).slice(0, 160)}`);
    const msg = ((await r.json()) as any).choices?.[0]?.message;
    if (!msg) throw new Error(`${c.provider}: no answer`);
    const calls = msg.tool_calls as { id: string; function: { name: string; arguments: string } }[] | undefined;
    if (!calls?.length) return String(msg.content ?? "").trim();
    messages.push(msg);
    for (const call of calls) {
      messages.push({ role: "tool", tool_call_id: call.id, content: await use(tools, call.function.name, call.function.arguments, progress) });
    }
  }
  return "I could not finish that.";
}

/**
 * The model on the phone (Qwen, or Apple's): tools in Qwen's own format, as text. The tools go in
 * the system prompt; the model answers <tool_call>{"name", "arguments"}</tool_call>; the result
 * goes back as <tool_response>, a few rounds at most.
 */
/** How long each round of the last answer took (ms), for the log. */
let lastRounds: number[] = [];
export function lastRoundsMs(): number[] { return lastRounds; }

async function onDevice(system: string, turns: Turn[], tools: Tool[], progress?: (s: string) => void, onText?: (t: string) => void, effort: Effort = "deep"): Promise<string> {
  let sys = system;
  if (tools.length) {
    sys += "\n\n# Tools\n\nYou may call one or more functions to assist with the user query.\n\n" +
      "You are provided with function signatures within <tools></tools> XML tags:\n<tools>\n" +
      tools.map(t => JSON.stringify({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })).join("\n") +
      "\n</tools>\n\nFor each function call, return a json object with function name and arguments within " +
      "<tool_call></tool_call> XML tags:\n<tool_call>\n{\"name\": <function-name>, \"arguments\": <args-json-object>}\n</tool_call>";
  }
  const messages: { role: "system" | "user" | "assistant"; content: string }[] = [{ role: "system", content: sys }, ...turns];
  // Each round is a whole question read again by the model. On the processor alone (the phone in a
  // pocket) that is a minute each: two at most there, four when the screen is on and Metal with it.
  const rounds = effort === "quick" ? 2 : 4;
  // How long each round took: a slow answer should say where the time went.
  const rounds_ms: number[] = [];
  lastRounds = rounds_ms;
  for (let round = 0; round < rounds; round++) {
    // The words as they come, unless it is calling a tool (then the tool's result is what counts).
    const piece = onText ? (t: string) => { const x = t.trimStart(); if (x && !/^[<`[]/.test(x) && !/<tool_call|<function=|```/.test(x)) onText(x); } : undefined;
    // A thinking model's reasoning (<think>…</think>) is not the answer.
    const t0 = Date.now();
    const answer = (await platform().deviceChat!(messages, piece, effort)).replace(/<think>[\s\S]*?<\/think>\s*/g, "").replace(/^[\s\S]*<\/think>\s*/, "");
    rounds_ms.push(Date.now() - t0);
    const calls = toolCalls(answer);
    if (!calls.length || !tools.length) return answer.replace(/<\/?tool_call>/g, "").trim();
    messages.push({ role: "assistant", content: answer });
    const results: string[] = [];
    for (const c of calls) {
      results.push(`<tool_response>\n${c ? await use(tools, c.name, JSON.stringify(c.args), progress) : "The call could not be read: write it as JSON in <tool_call></tool_call>."}\n</tool_response>`);
    }
    messages.push({ role: "user", content: results.join("\n") });
  }
  return "I could not finish that.";
}

/**
 * The tool calls in a model's answer, as each model writes them: Hermes JSON in <tool_call> (what the
 * instructions ask), Qwen 3.5's own XML (<function=name><parameter=k>v</parameter></function>), a
 * Python-like call (Gemma: name(k="v")). null: a call that could not be read (it is told so).
 */
export function toolCalls(answer: string): ({ name: string; args: Record<string, unknown> } | null)[] {
  const blocks = [...answer.matchAll(/<tool_call>\s*([\s\S]*?)\s*(?:<\/tool_call>|$)/g)].map(m => m[1]).filter(b => b.trim());
  // Qwen's XML with no <tool_call> around it.
  if (!blocks.length) for (const m of answer.matchAll(/<function=[\s\S]*?(?:<\/function>|$)/g)) blocks.push(m[0]);
  // Gemma's ```tool_code``` block.
  if (!blocks.length) for (const m of answer.matchAll(/```(?:tool_code|tool_call|python)\s*([\s\S]*?)```/g)) blocks.push(m[1]);
  return blocks.flatMap(b => {
    const got = readCall(b);
    return got.length ? got : [null];
  });
}

function readCall(b: string): { name: string; args: Record<string, unknown> }[] {
  b = b.trim();
  // {"name": ..., "arguments": {...}} (one, or a list of them).
  if (/^[[{]/.test(b) && /"name"\s*:/.test(b)) {
    try {
      const j = JSON.parse(b);
      return (Array.isArray(j) ? j : [j]).map((x: any) => {
        const a = x.arguments ?? x.parameters ?? x.function?.arguments ?? {};
        return { name: String(x.name ?? x.function?.name ?? ""), args: typeof a === "string" ? JSON.parse(a) : a };
      }).filter(x => x.name);
    } catch { /* not JSON after all: the others below */ }
  }
  // <function=open_app><parameter=name>Stocks</parameter></function>
  const fns = [...b.matchAll(/<function=([\w.-]+)>([\s\S]*?)(?:<\/function>|$)/g)];
  if (fns.length) {
    return fns.map(f => {
      const args: Record<string, unknown> = {};
      for (const p of f[2].matchAll(/<parameter=([\w.-]+)>\s*([\s\S]*?)\s*(?:<\/parameter>|(?=<parameter=)|$)/g)) args[p[1]] = literal(p[2]);
      return { name: f[1], args };
    });
  }
  // open_app(name="Stocks"), [a(x=1), b(y="z")]
  const out: { name: string; args: Record<string, unknown> }[] = [];
  for (const c of splitTop(b.replace(/^\[|\]$/g, ""), ",").map(x => x.trim())) {
    const m = /^([A-Za-z_][\w.]*)\s*\(([\s\S]*)\)$/.exec(c);
    if (!m) continue;
    const args: Record<string, unknown> = {};
    for (const kv of splitTop(m[2], ",")) {
      const k = kv.indexOf("=");
      if (k > 0) args[kv.slice(0, k).trim()] = literal(kv.slice(k + 1).trim());
    }
    out.push({ name: m[1].split(".").pop()!, args });
  }
  return out;
}

/** A value as a model wrote it: JSON, a Python literal, or plain text. */
function literal(v: string): unknown {
  v = v.trim();
  try { return JSON.parse(v); } catch { /* the others */ }
  const q = /^'([\s\S]*)'$/.exec(v);
  if (q) return q[1].replace(/\\'/g, "'");
  if (/^(True|False|None)$/.test(v)) return v === "True" ? true : v === "False" ? false : null;
  if (/^[[{]/.test(v)) {
    try { return JSON.parse(v.replace(/'/g, '"').replace(/\bTrue\b/g, "true").replace(/\bFalse\b/g, "false").replace(/\bNone\b/g, "null")); } catch { /* text */ }
  }
  return v;
}

/** `s` split on `sep` outside quotes and brackets. */
function splitTop(s: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0, quote = "", cur = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      cur += ch;
      if (ch === "\\") { cur += s[++i] ?? ""; continue; }
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if ("([{".includes(ch)) depth++;
    if (")]}".includes(ch)) depth--;
    if (ch === sep && depth === 0) { out.push(cur); cur = ""; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

async function use(tools: Tool[], name: string, args: string, progress?: (s: string) => void): Promise<string> {
  const tool = tools.find(t => t.name === name);
  if (!tool) return `No tool called ${name}.`;
  let parsed: Record<string, any> = {};
  try { parsed = args ? JSON.parse(args) : {}; } catch { return "The arguments were not valid JSON."; }
  progress?.(name);
  try {
    return (await tool.run(parsed)).slice(0, 6000);
  } catch (e) {
    return `Failed: ${(e as Error).message}`;
  }
}

/**
 * Text into another language, and the language it was in. The model finds
 * the language: whatever is spoken, in `to`; what is already in `to`, in `other`.
 */
const LANGUAGE: Record<string, string> = {
  it: "Italian", en: "English", es: "Spanish", fr: "French", de: "German", pt: "Portuguese", nl: "Dutch",
  ja: "Japanese", zh: "Chinese", ko: "Korean", ru: "Russian", ar: "Arabic", pl: "Polish", tr: "Turkish",
};
/** "it" -> "Italian" (the models follow a name better than a code). */
export function languageName(code: string): string {
  return LANGUAGE[code.slice(0, 2).toLowerCase()] ?? code;
}

/** The device's translator lacks these two languages (to download in its settings), or null. */
export let translatorNeeds: [string, string] | null = null;

/** A language's name in another language ("en" in "it": "inglese"), for the lenses. */
export function languageIn(code: string, inLang: string): string {
  try {
    return new Intl.DisplayNames([inLang], { type: "language" }).of(code.slice(0, 2)) ?? languageName(code);
  } catch {
    return languageName(code);
  }
}

export async function translate(text: string, to: string, other: string, from?: string): Promise<{ from: string; text: string }> {
  if (from && from !== "?") {
    // The language is known (the speech recognizer said it): a plain request, which small models
    // on the phone follow, instead of JSON.
    const target = from.slice(0, 2) === to ? other : to;
    // The device's own translator first (the iPhone's: on the phone, at once); the language
    // model, which takes seconds a sentence, only where there is none or its languages are not
    // downloaded (translatorNeeds says so, for whoever shows it).
    const own = platform().deviceTranslate;
    if (own) {
      const r = await own(text, from.slice(0, 2), target).catch(() => ({ text: "", status: "error" }));
      translatorNeeds = r.status === "download" ? [from.slice(0, 2), target] : null;
      if (r.status === "ok" && r.text.trim()) return { from: from.slice(0, 2), text: r.text.trim() };
    }
    const answer = await chat(
      `You are a translator. Translate the user's ${languageName(from)} text into ${languageName(target)}. ` +
        `Reply with the ${languageName(target)} translation only: no quotes, no notes, nothing else.`,
      [{ role: "user", content: text }],
    );
    return { from: from.slice(0, 2), text: answer.replace(/^["“]|["”]$/g, "").trim() };
  }
  const answer = await chat(
    `You translate speech for subtitles. Find the language of the user's text (ISO 639-1 code). ` +
      `If it is "${to}", translate it into "${other}"; otherwise into "${to}". ` +
      `Answer with JSON only: {"from": "<code>", "text": "<translation>"}. Keep it natural and short.`,
    [{ role: "user", content: text }],
  );
  const m = /\{[\s\S]*\}/.exec(answer);
  try {
    const j = JSON.parse(m ? m[0] : answer) as { from?: string; text?: string };
    return { from: (j.from ?? "?").slice(0, 2).toLowerCase(), text: j.text ?? answer };
  } catch {
    return { from: "?", text: answer };
  }
}
