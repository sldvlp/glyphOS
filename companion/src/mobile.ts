// SPDX-License-Identifier: GPL-3.0-or-later
/** The runtime's platform on the phone: settings and notes in the app's storage, the portable apps. */
import { Preferences } from "@capacitor/preferences";
import { Capacitor, registerPlugin } from "@capacitor/core";
import type { BackgroundGeolocationPlugin } from "@capacitor-community/background-geolocation";
import { CapacitorCalendar } from "@ebarooni/capacitor-calendar";
import { GlyphNative, toBase64 } from "./native.ts";
import type { App } from "../../runtime/src/api.ts";
import { config, setConfig, setConfigSaver, type Config } from "../../runtime/src/config.ts";
import type { AppLoader } from "../../runtime/src/glasses.ts";
import { setPlatform } from "../../runtime/src/platform.ts";
import navigator from "../../apps/navigator/app.ts";
import news from "../../apps/news/app.ts";
import stocks from "../../apps/stocks/app.ts";
import notes from "../../apps/notes/app.ts";
import notifications from "../../apps/notifications/app.ts";
import weather from "../../apps/weather/app.ts";
import translate from "../../apps/translate/app.ts";
import captions from "../../apps/captions/app.ts";
import teleprompter from "../../apps/teleprompter/app.ts";

const BackgroundGeolocation = registerPlugin<BackgroundGeolocationPlugin>("BackgroundGeolocation");

/** The apps that run on a phone (the others need a computer: `desktop: true`). */
const APPS: { dir: string; app: App }[] = [
  { dir: "navigator", app: navigator },
  { dir: "news", app: news },
  { dir: "stocks", app: stocks },
  { dir: "notes", app: notes },
  { dir: "notifications", app: notifications },
  { dir: "weather", app: weather },
  { dir: "translate", app: translate },
  { dir: "captions", app: captions },
  { dir: "teleprompter", app: teleprompter },
];
export const mobileApps: AppLoader = async () => APPS.filter(a => !a.app.desktop);

const watchers = new Map<string, Set<() => void>>();

export async function readText(key: string): Promise<string | null> {
  return (await Preferences.get({ key: `text.${key}` })).value;
}

export async function writeText(key: string, value: string): Promise<void> {
  await Preferences.set({ key: `text.${key}`, value });
  for (const w of watchers.get(key) ?? []) w();
}

/** What the phone has of its own (filled at start: see `probeNative`). */
let native = { chat: false, speech: false, notifications: false };
export async function probeNative(): Promise<typeof native> {
  try { native = await GlyphNative.available(); } catch { /* not built in (web) */ }
  return native;
}

let calendarAllowed = false;
async function calendar(): Promise<void> {
  if (calendarAllowed) return;
  await CapacitorCalendar.requestFullCalendarAccess().catch(() => {});
  await CapacitorCalendar.requestFullRemindersAccess().catch(() => {});
  calendarAllowed = true;
}

export const GEMMA_4B = "bartowski/google_gemma-3-4b-it-GGUF/google_gemma-3-4b-it-Q4_K_M.gguf";
export const GEMMA_1B = "bartowski/google_gemma-3-1b-it-GGUF/google_gemma-3-1b-it-Q4_K_M.gguf";
/** Automatic: Qwen 3.5, made for tools (Gemma did not call them, or called them wrong). */
export const AUTO_BIG = "bartowski/Qwen_Qwen3.5-4B-GGUF/Qwen_Qwen3.5-4B-Q4_K_M.gguf";
export const AUTO_SMALL = "bartowski/Qwen_Qwen3.5-2B-GGUF/Qwen_Qwen3.5-2B-Q4_K_M.gguf";
/** The model the last answer came from, and when: the one most likely still in the phone's memory. */
let lastModel = { id: "", at: 0 };

/** The answer being written on the phone, piece by piece, to whoever asked (one question at a time). */
let chatPiece: ((text: string) => void) | null = null;
let chatPieceOn = false;
function listenChatPieces(): void {
  if (chatPieceOn) return;
  chatPieceOn = true;
  GlyphNative.addListener("chatPiece", p => chatPiece?.(p.text)).catch(() => { chatPieceOn = false; });
}

export function useMobilePlatform(): void {
  setPlatform({
    kind: "mobile",
    readText,
    writeText,
    watchText: (key, changed) => {
      const set = watchers.get(key) ?? new Set();
      watchers.set(key, set);
      set.add(changed);
      return () => set.delete(changed);
    },
    addEvent: async e => {
      await calendar();
      await CapacitorCalendar.createEvent({ title: e.title, startDate: e.start.getTime(), endDate: e.end.getTime(), description: e.notes });
    },
    listCalendars: async () => {
      await calendar();
      const { calendars } = await CapacitorCalendar.listCalendars();
      return calendars.map(c => ({ id: c.id, title: c.title ?? c.accountName ?? "Calendar", color: c.color ?? undefined }));
    },
    listEvents: async (from, to, calendars) => {
      await calendar();
      const { result } = await CapacitorCalendar.listEventsInRange({ from: from.getTime(), to: to.getTime(), calendarIds: calendars });
      return result.map(e => ({ title: e.title, start: new Date(e.startDate), allDay: e.isAllDay }));
    },
    addReminder: async r => {
      await calendar();
      await CapacitorCalendar.createReminder({ title: r.title, dueDate: r.due?.getTime() });
    },
    // Apple Maps' search on the iPhone (shops, stations, house numbers, quick); Photon elsewhere.
    ...(Capacitor.getPlatform() === "ios" ? {
      searchPlaces: async (query: string, near?: { latitude: number; longitude: number } | null) => {
        const r = await GlyphNative.searchPlaces({ query, lat: near?.latitude, lon: near?.longitude });
        return r.places.map(p => ({ name: p.name, detail: p.detail || undefined, at: [p.lon, p.lat] as [number, number] }));
      },
    } : {}),
    watchPosition: fix => {
      let id: string | null = null;
      let stopped = false;
      BackgroundGeolocation.addWatcher(
        { backgroundMessage: "glyphOS: navigation on the glasses", backgroundTitle: "glyphOS", requestPermissions: true, stale: false, distanceFilter: 3 },
        (p, err) => {
          if (err || !p) return;
          fix({ latitude: p.latitude, longitude: p.longitude, speed: p.speed ?? null, heading: p.bearing ?? null, accuracy: p.accuracy, at: Date.now() });
        },
      ).then(w => { id = w; if (stopped) BackgroundGeolocation.removeWatcher({ id: w }); });
      return () => { stopped = true; if (id) BackgroundGeolocation.removeWatcher({ id }); };
    },
    // mailto: and pages: the system opens them (Mail, Safari); the app stays as it is.
    openUrl: url => { window.location.href = url; },
    speak: (text, language) => new Promise(resolve => {
      const synth = (globalThis as any).speechSynthesis as SpeechSynthesis | undefined;
      if (!synth) return resolve();
      synth.cancel();
      const u = new SpeechSynthesisUtterance(text);
      if (language) u.lang = language;
      u.onend = () => resolve();
      u.onerror = () => resolve();
      synth.speak(u);
    }),
    deviceOnScreen: native.chat ? async () => GlyphNative.onScreen().then(r => r.onScreen).catch(() => true) : undefined,
    deviceStopChat: native.chat ? async () => { await GlyphNative.stopChat().catch(() => {}); } : undefined,
    openPhoneApp: async name => GlyphNative.openPhoneApp({ name }).then(r => r.opened).catch(() => false),
    openDirections: async to => GlyphNative.openDirections(to as any).then(r => r.opened).catch(() => false),
    deviceChat: native.chat ? async (messages, piece, effort) => {
      listenChatPieces();
      chatPiece = piece ?? null;
      const system = messages.filter(m => m.role === "system").map(m => m.content).join("\n");
      const prompt = messages.filter(m => m.role !== "system").map(m => `${m.role === "user" ? "User" : "Assistant"}: ${m.content}`).join("\n");
      // Android's side takes system + prompt; the iPhone's the whole conversation (and Qwen's tools).
      // Answers for the lenses are short: 240 tokens at most (each one costs time on the phone).
      try {
        // "Automatic": the small model for quick things (much quicker), the larger for the rest; but
        // the larger already in memory (asked in the last minutes) answers the quick ones too: going
        // to the other model and back costs more (the phone loads it again) than it saves.
        // Off screen (the phone in a pocket, the user on another app) there is no Metal: the larger
        // model on the processor alone takes minutes, so the small one answers there, always.
        const screen = await GlyphNative.onScreen().then(r => r.onScreen).catch(() => true);
        const chosen = config().ai.chat.model || undefined;
        const bigWarm = lastModel.id === AUTO_BIG && Date.now() - lastModel.at < 5 * 60_000;
        const model = chosen === "auto" ? (!screen || (effort === "quick" && !bigWarm) ? AUTO_SMALL : AUTO_BIG) : chosen;
        lastModel = { id: model ?? "", at: Date.now() };
        // Words for the lenses are short; a drawing (show_card: a recipe, a table) needs room for its
        // data. Off screen, shorter: every token is on the processor.
        const maxTokens = !screen ? 260 : effort === "quick" ? 200 : 520;
        try {
          // `fallback`: the smaller model, for the phone to use instead if the memory will not hold
          // the larger one — an answer from the small one beats the app being closed mid-answer.
          return (await GlyphNative.chat({ messages, system, prompt, model, fallback: AUTO_SMALL, maxTokens })).text;
        } catch (e) {
          // The small one not downloaded yet: the larger answers.
          if (chosen !== "auto" || model !== AUTO_SMALL) throw e;
          lastModel = { id: AUTO_BIG, at: Date.now() };
          return (await GlyphNative.chat({ messages, system, prompt, model: AUTO_BIG, fallback: AUTO_SMALL, maxTokens: 520 })).text;
        }
      } finally {
        chatPiece = null;
      }
    } : undefined,
    lanSocket: Capacitor.getPlatform() === "ios" ? lanSocket : undefined,
    wake: Capacitor.getPlatform() === "ios" ? (host, mac) => GlyphNative.wake({ host, mac }) : undefined,
    deviceTranslate: Capacitor.getPlatform() === "ios"
      ? (text, from, to) => GlyphNative.translate({ text, from, to }).catch(() => ({ text: "", status: "unavailable" }))
      : undefined,
    deviceTranscribe: native.speech ? async (wav, language, quick) => {
      // "any:it,en": whichever of those it is surest of (Juno: the user's language and English).
      const codes = (c: string) => LOCALE[c] ?? (c.includes("-") ? c : `${c}-${c.toUpperCase()}`);
      const lang = `${quick ? "quick:" : ""}${language === "auto" ? `auto:${likelyLocales().join(",")}`
        : language.startsWith("any:") ? `auto:${language.slice(4).split(",").map(codes).join(",")}` : codes(language)}`;
      const b64 = toBase64(wav);
      // Whisper on the phone, glyphOS's own recognizer (never Apple's).
      const r = await GlyphNative.transcribe({ wav: b64, language: lang });
      if (r.language) heard(r.language);
      return { text: r.text, language: r.language, error: r.error };
    } : undefined,
  });
}

/**
 * Locked phone: iOS stops the app's code after a while, Android may too. A
 * location watcher keeps it running (iOS: the background location mode;
 * Android: a foreground service with its notification), so the apps and the
 * Dashboard keep going. A setting.
 *
 * iPhone: the app's own watcher (GlyphNative.keepAlive), which asks for the coarsest position:
 * the plugin's always asks for the best one, the GPS on all day, a warm phone and a flat battery.
 *
 * Not in the App Store's build (__STORE__): Apple allows the location service in the background
 * for location's own sake only (the Navigator's, while it guides), not to keep an app awake. That
 * build stays alive the way an accessory's app is meant to: it is a Bluetooth central
 * (UIBackgroundModes bluetooth-central), and iOS wakes it for everything the glasses send.
 */
declare const __STORE__: boolean;
/** Whether this build may keep itself running with the location service (not the App Store's on an iPhone). */
export const canKeepRunning = (): boolean => !(__STORE__ && Capacitor.getPlatform() === "ios");
let keepAwakeId: string | null = null;
let keptAlive = false;
export async function keepRunning(on: boolean): Promise<void> {
  if (!canKeepRunning()) return;
  if (Capacitor.getPlatform() === "ios") {
    if (on === keptAlive) return;
    await GlyphNative.keepAlive({ on });
    keptAlive = on;
    return;
  }
  if (on && !keepAwakeId) {
    keepAwakeId = await BackgroundGeolocation.addWatcher(
      { backgroundMessage: "glyphOS keeps your glasses running", backgroundTitle: "glyphOS", requestPermissions: true, stale: true, distanceFilter: 1000 },
      () => {},
    );
  } else if (!on && keepAwakeId) {
    await BackgroundGeolocation.removeWatcher({ id: keepAwakeId });
    keepAwakeId = null;
  }
}

/** The languages "auto" tries on the phone (its recognizer needs one): the ones heard lately first. */
const LOCALE: Record<string, string> = {
  it: "it-IT", en: "en-US", es: "es-ES", fr: "fr-FR", de: "de-DE", pt: "pt-PT", nl: "nl-NL",
  ja: "ja-JP", zh: "zh-CN", ko: "ko-KR", ru: "ru-RU", ar: "ar-SA", pl: "pl-PL", tr: "tr-TR",
};
let recent: string[] = [];
function heard(code: string): void {
  recent = [code, ...recent.filter(c => c !== code)].slice(0, 3);
}
function likelyLocales(): string[] {
  // The last heard first (a conversation stays in its language), then the user's, then the others
  // it may hear (settings): French heard is no longer read as English.
  const me = config().ai.me || navigator.language.slice(0, 2);
  const among = config().ai.hearAmong ?? ["en", "fr", "es", "de", "pt"];
  const codes = [me, ...recent, ...among, config().ai.translateTo];
  return [...new Set(codes.filter(Boolean).map(c => LOCALE[c] ?? (c.includes("-") ? c : `${c}-${c.toUpperCase()}`)))].slice(0, 6);
}

export async function loadSettings(): Promise<void> {
  // What Juno changes (stocks, feeds, the Dashboard): kept as the settings page keeps it.
  setConfigSaver(async c => { await Preferences.set({ key: "config", value: JSON.stringify(c) }); });
  const v = (await Preferences.get({ key: "config" })).value;
  if (v) {
    try { setConfig(JSON.parse(v) as Config); } catch { /* the defaults */ }
  }
}

export async function saveSettings(c: Config): Promise<void> {
  setConfig({ ...config(), ...c });
  await Preferences.set({ key: "config", value: JSON.stringify(config()) });
}

/** A place's coordinates (Open-Meteo's geocoding: free, no key). */
/** Cities and towns whose name starts with `q` (Open-Meteo's geocoding: no key), for a list to choose from. */
export async function cities(q: string, lang = "it"): Promise<{ place: string; detail: string; latitude: number; longitude: number }[]> {
  if (q.trim().length < 2) return [];
  const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=6&language=${lang}&name=${encodeURIComponent(q.trim())}`);
  if (!r.ok) return [];
  const j = (await r.json()) as { results?: { name: string; latitude: number; longitude: number; admin1?: string; country?: string }[] };
  return (j.results ?? []).map(g => ({ place: g.name, detail: [g.admin1, g.country].filter(Boolean).join(", "), latitude: g.latitude, longitude: g.longitude }));
}

/** The name of the place at a point (Photon, OpenStreetMap): the town, or the street. */
export async function placeAt(latitude: number, longitude: number): Promise<{ name: string; city: string } | null> {
  const r = await fetch(`https://photon.komoot.io/reverse?lat=${latitude}&lon=${longitude}&limit=1`);
  if (!r.ok) return null;
  const p = ((await r.json()) as any).features?.[0]?.properties;
  if (!p) return null;
  const street = p.street ? `${p.street}${p.housenumber ? " " + p.housenumber : ""}` : "";
  return { name: p.name || street || p.city || "", city: p.city || p.town || p.village || p.name || "" };
}

export async function geocode(place: string): Promise<{ place: string; latitude: number; longitude: number } | null> {
  const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=it&name=${encodeURIComponent(place)}`);
  if (!r.ok) return null;
  const j = (await r.json()) as { results?: { name: string; latitude: number; longitude: number }[] };
  const g = j.results?.[0];
  return g ? { place: g.name, latitude: g.latitude, longitude: g.longitude } : null;
}

// WebSockets to the home network through the native side (GlyphNative.lanOpen): each one's events.
const lanOpen = new Map<number, { text(t: string): void; closed(error?: string): void }>();
let lanListening = false;
async function lanSocket(url: string, on: { text(t: string): void; closed(error?: string): void }) {
  if (!lanListening) {
    lanListening = true;
    await (GlyphNative as any).addListener("lan", (e: { id: number; text?: string; closed?: boolean; error?: string }) => {
      const s = lanOpen.get(e.id);
      if (!s) return;
      if (e.closed) { lanOpen.delete(e.id); s.closed(e.error); } else if (e.text != null) s.text(e.text);
    });
  }
  const { id } = await GlyphNative.lanOpen({ url });
  lanOpen.set(id, on);
  return {
    send: (text: string) => GlyphNative.lanSend({ id, text }),
    close: () => { lanOpen.delete(id); void GlyphNative.lanClose({ id }); },
  };
}
