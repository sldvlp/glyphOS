// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Your calendars, stocks, news feed and place: runtime/config.json on a
 * computer (node-config.ts reads it), the settings in the phone app. Apps can
 * read it too, when they run (not when they load: it can change):
 *   import { config } from "../../runtime/src/config.ts";
 *   config().weather.place
 */
export interface Config {
  /** iCalendar links (Google Calendar: Settings > your calendar > "Secret address in iCal format"). */
  calendars?: string[];
  /** Yahoo Finance symbols: "AAPL", "NVDA", "FTSEMIB.MI", "^GSPC", "BTC-EUR"... */
  stocks?: string[];
  /** An RSS feed, and the name to show for it. */
  news?: { url: string; source: string };
  /** Where the weather app looks. */
  weather?: { place: string; latitude: number; longitude: number };
  /** The assistant, the transcript and the translator (ai.ts). */
  ai?: AiConfig;
}

/**
 * chat: who answers.
 *   openai     ChatGPT (key; model default gpt-4o-mini)
 *   anthropic  Claude (key; model default claude-haiku-4-5)
 *   deepseek   DeepSeek (key; deepseek-chat)
 *   local      anything that speaks OpenAI's API on your network: Ollama
 *              (http://mac.local:11434/v1, model qwen2.5), LM Studio
 *              (http://mac.local:1234/v1), llama.cpp's server...
 *   device     the phone's own model (iPhone: Apple Intelligence), no network
 * speech: who listens.
 *   openai     Whisper (key): the language is found by itself
 *   local      a Whisper server with OpenAI's API on your network
 *              (faster-whisper-server / speaches, LocalAI...)
 *   device     the phone's own recognizer (needs `language`)
 */
export interface AiConfig {
  chat: { provider: "openai" | "anthropic" | "deepseek" | "local" | "device"; key?: string; model?: string; url?: string };
  speech: { provider: "openai" | "local" | "device"; key?: string; model?: string; url?: string; language?: string };
  /** The translator's language ("it", "en"...); and the one to translate into when you speak it. */
  translateTo: string;
  translateFrom: string;
  /** The assistant's web search: "duckduckgo" (no key). */
  search?: "duckduckgo";
  /** The assistant says its answers out loud too (the phone's or the computer's voice). */
  speak?: boolean;
}

export const DEFAULT_CONFIG: Required<Config> = {
  calendars: [],
  stocks: ["AAPL", "NVDA", "FTSEMIB.MI", "BTC-EUR"],
  news: { url: "https://www.ansa.it/sito/ansait_rss.xml", source: "ANSA" },
  weather: { place: "Milano", latitude: 45.4642, longitude: 9.19 },
  ai: {
    chat: { provider: "openai" },
    speech: { provider: "openai" },
    translateTo: "it",
    translateFrom: "en",
    search: "duckduckgo",
  },
};



let current: Required<Config> = DEFAULT_CONFIG;

export const config = (): Required<Config> => current;
export function setConfig(c: Config): void {
  current = { ...DEFAULT_CONFIG, ...c };
}
