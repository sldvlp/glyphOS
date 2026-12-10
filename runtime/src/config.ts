// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Your calendars, stocks, news feed and place: runtime/config.json on a
 * computer (node-config.ts reads it), the settings in the phone app. Apps can
 * read it too, when they run (not when they load: it can change):
 *   import { config } from "../../runtime/src/config.ts";
 *   config().weather.place
 */
/**
 * A place on the Dashboard: what, and where on its grid of 4 columns and 2 rows. The kind is a
 * built-in widget, or one of the user's own by its id ("A".."H").
 */
export type BuiltIn = "clock" | "calendar" | "notifications" | "weather" | "stocks" | "chart" | "news";
export interface DashPlace { kind: BuiltIn | string; x: number; y: number; w: number; h: number }

/** A widget the user made: a label and a text the runtime works out (every couple of minutes). */
export interface CustomWidget {
  id: string; // "A".."H"
  type: "text" | "feed" | "stock" | "countdown" | "web" | "weather";
  label: string;
  text?: string;      // text: what it says
  url?: string;       // feed: an RSS address; web: an address (JSON or text)
  path?: string;      // web: where the value is in the JSON ("data.price", "items.0.name")
  suffix?: string;    // web: after the value ("°C", " EUR")
  symbol?: string;    // stock: AAPL, ENI.MI, BTC-EUR
  date?: string;      // countdown: YYYY-MM-DD (or with a time)
  place?: string; latitude?: number; longitude?: number; // weather: another city
}

export interface Config {
  /** iCalendar links (Google Calendar: Settings > your calendar > "Secret address in iCal format"). */
  calendars?: string[];
  /** Yahoo Finance symbols: "AAPL", "NVDA", "FTSEMIB.MI", "^GSPC", "BTC-EUR"... */
  stocks?: string[];
  /** The News widget's feed (one of the News app's), and the name to show for it. */
  news?: { url: string; source: string };
  /** The News app's feeds: what it reads, and what the News widget picks from. Unset: just `news`. */
  newsFeeds?: { url: string; source: string }[];
  /** The Stocks widget's symbols (some of the Stocks app's `stocks`); unset: all of them. */
  stocksShown?: string[];
  /** Saved places (the Navigator's favourites): "Casa", "Lavoro", "Palestra"... and where they are. */
  places?: { name: string; detail?: string; at: [number, number] }[];
  /**
   * The Dashboard's right side (two places) and its bottom strip, as the phone sets them:
   * places: calendar | notifications | weather | stocks | chart | news | none;
   * strip: ticker (stocks and news) | stocks | news | none. chart: the symbol drawn as a line.
   */
  dashboard?: {
    top?: string; bottom?: string; strip: string; chart?: string; places?: DashPlace[];
    /** The strip along the bottom: what scrolls in it, in order (kinds, as places). Unset: `strip`. */
    stripItems?: string[];
  };
  /** The user's own widgets. */
  widgets?: CustomWidget[];
  /** The phone's own calendars on the Dashboard (their ids; empty: all of them), when phoneCalendar is on. */
  phoneCalendars?: string[];
  phoneCalendar?: boolean;
  /** Stock prices in this currency ("EUR", "USD"), converted when quoted in another; "" as quoted. */
  currency?: string;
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
  /** The language the user speaks to the assistant ("it"): heard in it, answered in it. */
  me?: string;
  translateFrom: string;
  /** The assistant's web search: "duckduckgo" (no key). */
  search?: "duckduckgo";
  /** The assistant says its answers out loud too (the phone's or the computer's voice). */
  speak?: boolean;
  /**
   * What Translate and Transcribe hear: a language ("fr"), or unset / "auto" for any of `hearAmong`
   * (the phone's recognizer needs a list to choose from; Whisper finds it by itself).
   */
  hearFor?: { translate?: string; transcribe?: string };
  /** The languages "auto" chooses among (default: the user's, English, French, Spanish, German). */
  hearAmong?: string[];
  /**
   * Claude, for what the phone's model cannot do well (the hardest requests): the user's own key.
   * Unset: the phone's model does everything.
   */
  /** Claude, for what the phone's model cannot do. `offScreen`: and for everything while the app is
   *  not on screen, where the phone has no Metal and its own model takes minutes (default: yes). */
  /**
   * Claude: `offScreen` for everything while the app is off screen, `always` whenever the phone
   * has a connection (the phone's own model then only answers with no line out). `light`: the
   * model used off screen, where a small one is quick and costs little.
   */
  expert?: { key: string; model?: string; offScreen?: boolean; always?: boolean; light?: string };
}

export const DEFAULT_CONFIG: Required<Config> = {
  calendars: [],
  stocks: ["AAPL", "NVDA", "FTSEMIB.MI", "BTC-EUR"],
  news: { url: "https://www.ansa.it/sito/ansait_rss.xml", source: "ANSA" },
  newsFeeds: [],
  stocksShown: [],
  places: [],
  weather: { place: "Milano", latitude: 45.4642, longitude: 9.19 },
  dashboard: {
    strip: "ticker", chart: "",
    places: [
      { kind: "clock", x: 0, y: 0, w: 2, h: 2 }, { kind: "calendar", x: 2, y: 0, w: 2, h: 1 },
      { kind: "notifications", x: 2, y: 1, w: 2, h: 1 },
    ],
  },
  currency: "EUR",
  widgets: [],
  phoneCalendar: false,
  phoneCalendars: [],
  ai: {
    // On the phone itself to begin with: it costs nothing, needs no key and works with no line
    // out. The settings still take a server of your own (Ollama on a Mac) or a paid one.
    chat: { provider: "device" },
    speech: { provider: "device" },
    translateTo: "it",
    me: "it",
    translateFrom: "en",
    search: "duckduckgo",
  },
};



let current: Required<Config> = DEFAULT_CONFIG;

export const config = (): Required<Config> => current;
export function setConfig(c: Config): void {
  // `ai` as a whole from the settings would lose what they never set (the language the user speaks:
  // without it the recognizer guessed, and English won).
  current = { ...DEFAULT_CONFIG, ...c, ai: { ...DEFAULT_CONFIG.ai, ...(c.ai ?? {}) } };
}

// ── changed from inside (Juno: "add Apple to the stocks", "the news from ANSA") ──────────────

let saver: ((c: Required<Config>) => Promise<void>) | null = null;
const listeners = new Set<() => void>();
/** Where the settings are kept (the phone app's storage, config.json): set by the platform. */
export function setConfigSaver(save: (c: Required<Config>) => Promise<void>): void {
  saver = save;
}
/** Told whenever the settings change from inside (the phone's pages, the Dashboard redraw). */
export function onConfig(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
/** The settings, changed and kept: what Juno changes, the phone shows and the Dashboard draws. */
export async function updateConfig(patch: Config): Promise<void> {
  setConfig({ ...current, ...patch });
  await saver?.(current).catch(e => console.error(e));
  for (const f of listeners) { try { f(); } catch (e) { console.error(e); } }
}
