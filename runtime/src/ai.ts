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
export function setWhisper(state: "none" | "preparing" | "ready", seconds = 0, expected = 45): void {
  whisperOnPhone = state;
  readyBy = state === "preparing" ? Date.now() + (expected - seconds) * 1000 : 0;
}
/** Seconds left until Whisper is loaded (a countdown; 0: any moment now); null when not loading. */
export function whisperLeft(): number | null {
  return whisperOnPhone === "preparing" ? Math.max(0, Math.round((readyBy - Date.now()) / 1000)) : null;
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
        it: "Whisper si sta caricando sul telefono: pronto tra circa {s}. Glielo dico io",
        en: "Whisper is loading on the phone: ready in about {s}. I'll tell you",
        es: "Whisper se está cargando en el teléfono: listo en unos {s}. Yo le aviso",
        fr: "Whisper se charge sur le téléphone : prêt dans environ {s}. Je vous préviens",
        de: "Whisper lädt auf dem Telefon: bereit in etwa {s}. Ich sage Bescheid",
        pt: "O Whisper está a carregar no telefone: pronto dentro de cerca de {s}. Eu aviso",
      };
      const now: Record<string, string> = {
        it: "Whisper si sta caricando sul telefono: ancora qualche secondo. Glielo dico io",
        en: "Whisper is loading on the phone: a few more seconds. I'll tell you",
        es: "Whisper se está cargando en el teléfono: unos segundos más. Yo le aviso",
        fr: "Whisper se charge sur le téléphone : encore quelques secondes. Je vous préviens",
        de: "Whisper lädt auf dem Telefon: noch ein paar Sekunden. Ich sage Bescheid",
        pt: "O Whisper está a carregar no telefone: mais uns segundos. Eu aviso",
      };
      const me = ai().me || "it";
      if (left <= 2) return now[me] ?? now.en;
      const s = left >= 60 ? `${Math.floor(left / 60)} min ${left % 60} s` : `${left} s`;
      return (soon[me] ?? soon.en).replace("{s}", s);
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
export async function chat(system: string, turns: Turn[], tools: Tool[] = [], progress?: (s: string) => void): Promise<string> {
  const c = ai().chat;
  if (c.provider === "device") return onDevice(system, turns, tools, progress);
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
async function onDevice(system: string, turns: Turn[], tools: Tool[], progress?: (s: string) => void): Promise<string> {
  let sys = system;
  if (tools.length) {
    sys += "\n\n# Tools\n\nYou may call one or more functions to assist with the user query.\n\n" +
      "You are provided with function signatures within <tools></tools> XML tags:\n<tools>\n" +
      tools.map(t => JSON.stringify({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })).join("\n") +
      "\n</tools>\n\nFor each function call, return a json object with function name and arguments within " +
      "<tool_call></tool_call> XML tags:\n<tool_call>\n{\"name\": <function-name>, \"arguments\": <args-json-object>}\n</tool_call>";
  }
  const messages: { role: "system" | "user" | "assistant"; content: string }[] = [{ role: "system", content: sys }, ...turns];
  for (let round = 0; round < 4; round++) {
    const answer = await platform().deviceChat!(messages);
    const calls = [...answer.matchAll(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g)];
    if (!calls.length || !tools.length) return answer.replace(/<\/?tool_call>/g, "").trim();
    messages.push({ role: "assistant", content: answer });
    const results: string[] = [];
    for (const m of calls) {
      let name = "", args = "{}";
      try {
        const j = JSON.parse(m[1]);
        name = j.name;
        args = JSON.stringify(j.arguments ?? {});
      } catch { /* the model's JSON */ }
      results.push(`<tool_response>\n${await use(tools, name, args, progress)}\n</tool_response>`);
    }
    messages.push({ role: "user", content: results.join("\n") });
  }
  return "I could not finish that.";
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
