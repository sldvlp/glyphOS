// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Speech to text, and a language model that can use tools, from whichever
 * provider the settings name (config.ts, AiConfig): ChatGPT, Claude,
 * DeepSeek, a model on your network (Ollama, LM Studio: OpenAI's API), or the
 * phone's own. Plain fetch: it runs on a computer and in the phone app.
 */
import { wav } from "./audio.ts";
import { config, type AiConfig } from "./config.ts";
import { platform } from "./platform.ts";

const DEFAULT_MODEL: Record<AiConfig["chat"]["provider"], string> = {
  openai: "gpt-5.4-mini",
  anthropic: "claude-haiku-5-5",
  deepseek: "deepseek-chat",
  local: "qwen2.5",
  device: "",
};
const BASE: Partial<Record<AiConfig["chat"]["provider"], string>> = {
  openai: "https://api.openai.com/v1",
  deepseek: "https://api.deepseek.com/v1",
};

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
  const c = kind === "chat" ? ai().chat : ai().speech;
  if (c.provider === "device") {
    const has = kind === "chat" ? platform().deviceChat : platform().deviceTranscribe;
    if (!has) return "This device has no model of its own: pick another in the settings";
    if (kind === "speech" && whisperOnPhone === "preparing") {
      const left = whisperLeft() ?? 0;
      const soon: Record<string, string> = {
        it: "Mi sto preparando sul telefono: pronto tra circa {s}. Glielo dico io",
        en: "I'm getting ready on the phone: ready in about {s}. I'll tell you",
        es: "Me estoy preparando en el teléfono: listo en unos {s}. Yo le aviso",
        fr: "Je me prépare sur le téléphone : prêt dans environ {s}. Je vous préviens",
        de: "Ich bereite mich auf dem Telefon vor: bereit in etwa {s}. Ich sage Bescheid",
        pt: "Estou a preparar-me no telefone: pronto dentro de cerca de {s}. Eu aviso",
      };
      // The one-off compiling for the phone's chip: said as what it is, so the wait makes sense
      // (it happens once, and the ear is quicker ever after).
      const chip: Record<string, string> = {
        it: "Preparo l'orecchio per il chip del telefono: una volta sola, {s} circa. Poi sarò molto più rapido, e glielo dico io",
        en: "I'm getting my ear ready for the phone's chip: once only, about {s}. I'll be much quicker after, and I'll tell you",
        es: "Preparo el oído para el chip del teléfono: una sola vez, unos {s}. Después seré mucho más rápido, y le aviso",
        fr: "Je prépare mon oreille pour la puce du téléphone : une seule fois, environ {s}. Je serai bien plus rapide ensuite, et je vous préviens",
        de: "Ich bereite mein Ohr für den Chip des Telefons vor: nur einmal, etwa {s}. Danach bin ich viel schneller, und ich sage Bescheid",
        pt: "Estou a preparar o ouvido para o chip do telefone: uma só vez, cerca de {s}. Depois serei bem mais rápido, e eu aviso",
      };
      const late: Record<string, string> = {
        it: "Mi sto preparando sul telefono da {s}: quasi pronto. Glielo dico io",
        en: "I've been getting ready on the phone for {s}: almost there. I'll tell you",
        es: "Llevo {s} preparándome en el teléfono: casi listo. Yo le aviso",
        fr: "Je me prépare sur le téléphone depuis {s} : presque prêt. Je vous préviens",
        de: "Ich bereite mich seit {s} auf dem Telefon vor: fast bereit. Ich sage Bescheid",
        pt: "Estou a preparar-me no telefone há {s}: quase pronto. Eu aviso",
      };
      const me = ai().me || "it";
      const secs = (n: number) => n >= 60 ? `${Math.floor(n / 60)} min ${n % 60} s` : `${n} s`;
      // Longer than the last time: a new countdown, a quarter of the time so far (never a still
      // "a few seconds", never counting up).
      void late;
      // Past the estimate: "almost ready", no new count (it went round 5-4-3 again and again).
      const almost: Record<string, string> = {
        it: "Mi sto preparando sul telefono: quasi pronto. Glielo dico io",
        en: "I'm getting ready on the phone: almost there. I'll tell you",
        es: "Me estoy preparando en el teléfono: casi listo. Yo le aviso",
        fr: "Je me prépare sur le téléphone : presque prêt. Je vous préviens",
        de: "Ich bereite mich auf dem Telefon vor: fast bereit. Ich sage Bescheid",
        pt: "Estou a preparar-me no telefone: quase pronto. Eu aviso",
      };
      if (whisperStage === "ane" && left > 2) return (chip[me] ?? chip.en).replace("{s}", secs(left));
      if (left <= 2) return almost[me] ?? almost.en;
      return (soon[me] ?? soon.en).replace("{s}", secs(left));
    }
    if (kind === "speech" && whisperOnPhone === "none") {
      const said: Record<string, string> = {
        it: "Whisper non è ancora scaricato sul telefono: lo scarichi in Impostazioni → Intelligenza → Chi ascolta",
        es: "Whisper aún no está descargado en el teléfono: descárguelo en Ajustes → Inteligencia → Quién escucha",
        fr: "Whisper n'est pas encore téléchargé sur le téléphone : téléchargez-le dans Réglages → Intelligence → Qui écoute",
        de: "Whisper ist noch nicht auf dem Telefon: in Einstellungen → Intelligenz → Wer zuhört laden",
        pt: "O Whisper ainda não foi descarregado no telefone: descarregue-o em Ajustes → Inteligência → Quem ouve",
      };
      return said[ai().me || "it"] ?? "Whisper is not downloaded yet on the phone: download it in Settings → Intelligence → Who listens";
    }
    if (kind === "chat" && deviceModel && !deviceModel.ready) {
      const n = deviceModel.name ? ` (${deviceModel.name})` : "";
      const said: Record<string, string> = {
        it: `Il modello per rispondere${n} non è ancora scaricato sul telefono: lo scarichi in Impostazioni → Intelligenza`,
        es: `El modelo para responder${n} aún no está descargado en el teléfono: descárguelo en Ajustes → Inteligencia`,
        fr: `Le modèle de réponse${n} n'est pas encore téléchargé sur le téléphone : téléchargez-le dans Réglages → Intelligence`,
        de: `Das Antwortmodell${n} ist noch nicht auf dem Telefon: in Einstellungen → Intelligenz herunterladen`,
        pt: `O modelo de resposta${n} ainda não foi descarregado no telefone: descarregue-o em Ajustes → Inteligência`,
      };
      return said[ai().me || "it"] ?? `The answering model${n} is not downloaded yet on the phone: download it in Settings → Intelligence`;
    }
    return null;
  }
  if (c.provider === "local") return c.url ? null : "Set the address of your server in the settings";
  const real = c.key && !c.key.includes("...");
  return real ? null : `Add your ${c.provider === "openai" ? "OpenAI" : c.provider === "anthropic" ? "Anthropic" : "DeepSeek"} key in the settings`;
}

// ── speech ───────────────────────────────────────────────────────────────────

/** error: why nothing was heard, when the recognizer failed (not when nothing was said). */
export interface Transcript { text: string; language?: string; error?: string }

/** The language an app hears (Translate, Transcribe): the one set for it, or undefined for any. */
export function hearing(app: "translate" | "transcribe"): string | undefined {
  const l = config().ai.hearFor?.[app];
  // Unset or "auto": whichever language is spoken (every one glyphOS speaks, the user's first).
  return l && l !== "auto" ? l : undefined;
}

export async function transcribe(pcm: Int16Array, language?: string, quick = false): Promise<Transcript> {
  const s = ai().speech;
  if (s.provider === "device") {
    const lang = language ?? s.language ?? "auto";
    const r = await platform().deviceTranscribe!(wav(pcm), lang, quick);
    return { text: r.text.trim(), language: r.language || (lang === "auto" || lang.startsWith("any:") ? undefined : lang.slice(0, 2)), error: r.error };
  }
  const base = s.provider === "local" ? s.url!.replace(/\/$/, "") : "https://api.openai.com/v1";
  const model = s.model || (s.provider === "local" ? "Systran/faster-whisper-small" : "gpt-transcribe");
  const form = new FormData();
  form.append("file", new Blob([wav(pcm)], { type: "audio/wav" }), "speech.wav");
  form.append("model", model);
  // Whisper models say which language they heard; the newer ones only the text.
  const verbose = /whisper/i.test(model);
  form.append("response_format", verbose ? "verbose_json" : "json");
  if (language && !language.startsWith("any:") && language !== "auto") form.append("language", language);
  const r = await reach(`${base}/audio/transcriptions`, {
    method: "POST",
    headers: s.key ? { Authorization: `Bearer ${s.key}` } : {},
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
const ACTS = /\b(apri\w*|chiudi|metti\w*|togli\w*|aggiungi\w*|rimuovi|sostituisci|cambia\w*|imposta\w*|ricorda\w*|segna\w*|cerca\w*|trova\w*|mostra\w*|fammi|portami|naviga\w*|avvia|ferma|timer|sveglia|nota|note|mail|meteo|tempo fa|piove|borsa|titol\w*|azion\w*|notizie|notifiche|dashboard|home|calendario|promemoria|traduci|trascrivi|open|close|put|remove|add|replace|change|set|remember|search|find|show|take me|navigate|start|stop|weather|rain|stocks?|news|notifications|calendar|remind|abre|pon|quita|añade|ouvre|mets|ajoute|öffne|setze|füge|abra|põe|adiciona)\b/i;
/** Something to draw (a recipe, a table, a chart, a ranking): show_card, which the larger model fills well. */
const DRAWN = /\b(ricett\w*|ingredienti|tabell\w*|grafic\w*|classifica|elenc\w*|lista|passaggi|confronto|top \d+|recipes?|ingredients|tables?|charts?|graphs?|ranking|list|steps|receta\w*|tablas?|gr[aá]fic\w*|lista|recett\w*|tableau\w*|graphique\w*|liste|rezept\w*|tabelle\w*|diagramm\w*|receit\w*|tabela\w*)\b/i;
export function effortOf(question: string): Effort {
  const words = question.trim().split(/\s+/).length;
  return words > 14 || DEEP.test(question) || ACTS.test(question) || DRAWN.test(question) ? "deep" : "quick";
}

export async function chat(system: string, turns: Turn[], tools: Tool[] = [], progress?: (s: string) => void, onText?: (t: string) => void, effort: Effort = "deep"): Promise<string> {
  const c = ai().chat;
  if (c.provider === "device") return onDevice(system, turns, tools, progress, onText, effort);
  return c.provider === "anthropic" ? claude(c, system, turns, tools, progress) : openai(c, system, turns, tools, progress);
}

async function openai(c: AiConfig["chat"], system: string, turns: Turn[], tools: Tool[], progress?: (s: string) => void): Promise<string> {
  const base = (c.provider === "local" ? c.url! : BASE[c.provider]!).replace(/\/$/, "");
  const messages: any[] = [{ role: "system", content: system }, ...turns];
  for (let round = 0; round < 5; round++) {
    const r = await reach(`${base}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(c.key ? { Authorization: `Bearer ${c.key}` } : {}) },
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

/** Claude with the user's expert key (config ai.expert), whatever answers otherwise; null: no key. */
export function expert(light = false): AiConfig["chat"] | null {
  const e = ai().expert;
  if (!e?.key) return null;
  // Off screen, a small model: quick, and it costs little for the pocket's questions.
  const model = light ? (e.light || "claude-haiku-5-5") : (e.model || "claude-sonnet-5-5");
  return { provider: "anthropic", key: e.key, model };
}
/** Claude answers everything while the app is off screen, where the phone's own model crawls. */
export function expertOffScreen(): boolean {
  const e = ai().expert;
  return !!e?.key && e.offScreen !== false;
}
/** Claude answers whenever the phone has a line out; the phone's own model only when it has none. */
export function expertAlways(): boolean {
  const e = ai().expert;
  return !!e?.key && e.always === true;
}
/** A line out, as the phone sees it: no line, and nothing in the cloud is tried. */
export function online(): boolean {
  const n = (globalThis as { navigator?: { onLine?: boolean } }).navigator;
  return n?.onLine !== false;
}
export async function askExpert(system: string, turns: Turn[], tools: Tool[] = [], progress?: (s: string) => void, light = false): Promise<string> {
  const c = expert(light);
  if (!c) throw new Error("No Claude key in the settings");
  return claude(c, system, turns, tools, progress);
}

async function claude(c: AiConfig["chat"], system: string, turns: Turn[], tools: Tool[], progress?: (s: string) => void): Promise<string> {
  const messages: any[] = turns.map(t => ({ role: t.role, content: t.content }));
  for (let round = 0; round < 5; round++) {
    const r = await reach("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": c.key ?? "",
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify({
        model: c.model || DEFAULT_MODEL.anthropic,
        max_tokens: 1024,
        system,
        messages,
        ...(tools.length ? { tools: tools.map(t => ({ name: t.name, description: t.description, input_schema: t.parameters })) } : {}),
      }),
    });
    if (!r.ok) throw new Error(`anthropic: ${r.status} ${(await r.text()).slice(0, 160)}`);
    const j = (await r.json()) as { content: any[]; stop_reason: string };
    const uses = j.content.filter(b => b.type === "tool_use");
    if (j.stop_reason !== "tool_use" || !uses.length) {
      return j.content.filter(b => b.type === "text").map(b => b.text).join("\n").trim();
    }
    messages.push({ role: "assistant", content: j.content });
    const results = [];
    for (const u of uses) {
      results.push({ type: "tool_result", tool_use_id: u.id, content: await use(tools, u.name, JSON.stringify(u.input ?? {}), progress) });
    }
    messages.push({ role: "user", content: results });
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

export async function translate(text: string, to: string, other: string, from?: string): Promise<{ from: string; text: string }> {
  if (from && from !== "?") {
    // The language is known (the speech recognizer said it): a plain request, which small models
    // on the phone follow, instead of JSON.
    const target = from.slice(0, 2) === to ? other : to;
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
