// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * glyphOS companion: the runtime (the apps, the Dashboard) running on the
 * phone, the glasses over Bluetooth, and the glasses' settings.
 */
import { App as Cap } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { config, onConfig } from "../../runtime/src/config.ts";
import { setStatusSource, type ArmTech } from "../../runtime/src/status.ts";
import { missing, setDeviceModel, setWhisper, transcribe } from "../../runtime/src/ai.ts";
/** "google/gemma-3-1b-it-GGUF/…q4_k_m.gguf" -> "gemma-3-1b-it". */
const shortModel = (m: string) => (m.split("/")[1] ?? m).replace(/-GGUF$/i, "");
import { visualHtml } from "../../runtime/src/visual.ts";
import { onMemory, recall } from "../../runtime/src/memory.ts";
import { platform } from "../../runtime/src/platform.ts";
import { Dashboard } from "../../runtime/src/dashboard.ts";
import { Glasses } from "../../runtime/src/glasses.ts";
import { L2, language } from "../../runtime/src/link.ts";
import { navigation, routeOptions, suggest, type Mode, type Place, type RouteOption } from "../../runtime/src/nav.ts";
import { NavMap } from "./navmap.ts";
import { timer } from "../../runtime/src/timer.ts";
import { findNotes, parseNotes, writeNotes } from "../../runtime/src/notes.ts";
import { assistantLink, setIntent } from "../../runtime/src/intent.ts";
import { juno } from "../../runtime/src/juno.ts";
import { wav } from "../../runtime/src/audio.ts";
import { lastAudio } from "../../runtime/src/status.ts";
import { headlines, KNOWN_FEEDS, newsFeeds, sourceOf, type Feed } from "../../runtime/src/news.ts";
import { money, pct, quote, shortName } from "../../runtime/src/stocks.ts";
import { PhoneMic } from "./phonemic.ts";
import { resolveSymbol } from "../../runtime/src/company.ts";
import { weatherWords } from "../../runtime/src/dashboard.ts";
import type { CustomWidget, DashPlace } from "../../runtime/src/config.ts";
import { Pair, type Arm } from "./ble.ts";
import { AUTO_BIG, AUTO_SMALL, cities, geocode, GEMMA_4B, canKeepRunning, keepRunning, placeAt, loadSettings, mobileApps, probeNative, readText, saveSettings, useMobilePlatform, writeText } from "./mobile.ts";
import { GlyphNative, toBase64 } from "./native.ts";
import { Lens } from "./lens.ts";
import { setLanguage, t } from "./i18n.ts";
import { initRing } from "./ring.ts"; // кольцо QRing R08: карточка в Settings > R08 (подключение, батарея, клавиши)
import { Preferences } from "@capacitor/preferences";

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const logLines: string[] = [];
// The last session's log, kept across a crash (the debug file shows what came before it).
let lastSession: string[] = [];
try { lastSession = JSON.parse(localStorage.getItem("glyph.log") ?? "[]"); } catch { /* none */ }
let logSave: ReturnType<typeof setTimeout> | null = null;
function saveLog(): void {
  if (!logSave) logSave = setTimeout(() => { logSave = null; try { localStorage.setItem("glyph.log", JSON.stringify([...logLines.slice(0, 120), ...traceTail()])); } catch { /* full */ } }, 500);
}
function log(s: string): void {
  const line = `${new Date().toLocaleTimeString()}  ${s}`;
  console.log(line);
  logLines.unshift(line);
  logLines.length = Math.min(logLines.length, 200);
  // Juno's lines at once (a crash right after must not lose them); the rest a moment later.
  if (s.startsWith("Juno")) { try { localStorage.setItem("glyph.log", JSON.stringify([...logLines.slice(0, 120), ...traceTail()])); } catch { /* full */ } }
  else saveLog();
  const el = $("#log");
  if (el) el.textContent = logLines.join("\n");
  // The glasses' Status page shows the last lines too (not more than once a few seconds).
  if (!infoTimer) infoTimer = setTimeout(() => {
    infoTimer = null;
    (globalThis as any).glyphDashboard?.info(__APP_VERSION__, logLines.slice(0, 2).map(l => l.replace(/^\S+\s+/, "")));
  }, 3000);
}
let infoTimer: ReturnType<typeof setTimeout> | null = null;

const native = await probeNative();
useMobilePlatform();
await loadSettings();
// The app in the language chosen (the assistant's), from the first screen.
setLanguage(config().ai.me || (navigator.language || "it").slice(0, 2));

// The AI on the phone itself, free and offline (Apple Intelligence or Gemini Nano, the phone's
// own speech recognizer): the default wherever no other service was set up (no key).
{
  const ai = config().ai;
  const unset = (p: { provider: string; url?: string }) => p.provider === "local" && !p.url;
  const chat = unset(ai.chat) && native.chat ? { provider: "device" as const, model: "qwen2.5-1.5b" } : ai.chat;
  const speech = unset(ai.speech) && native.speech ? { provider: "device" as const } : ai.speech;
  if (chat !== ai.chat || speech !== ai.speech) await saveSettings({ ai: { ...ai, chat, speech } });
}

const pair = new Pair();
const glasses = new Glasses("glasses", pair, mobileApps);
glasses.onLog = log;
// The Dashboard's editor shows it on a lens of its own, glasses or not: the same messages.
const dashLens = new Lens(document.querySelector("#dash-preview") as HTMLCanvasElement);
const previewReady = dashLens.load().then(() => {
  dashLens.keepTicking();
  dashLens.host(language()); // the preview in the app's language, as the glasses
  for (const m of dashboard.messages()) dashLens.host(m); // what was sent before it was ready
  dashLens.stand(0);
}).catch(() => {});
const dashboard = new Dashboard(null, msg => { glasses.send(msg); dashLens.host(msg); }, s => log(`dashboard: ${s}`));
// Juno changed the settings (a stock, a feed, a widget): the Dashboard drawn again, the pages too.
onConfig(() => { dashboard.refresh(); render(); });
glasses.host = dashboard;
(globalThis as any).glyphDashboard = dashboard;
dashboard.info(__APP_VERSION__, []);
pair.onLog = log;
// The glasses' messages one after the other: an app opening (TAB) is done before the hold that
// follows it (the right bar's shortcut: the Assistant, then "hold") reaches it.
let inbox: Promise<void> = Promise.resolve();
// The page drawn again after the glasses' messages, a few times a second at most, never for the
// microphone's pieces: drawn (and translated) after each of the 50 pieces a second, the app fell
// seconds behind, the voice reached Juno after it had stopped listening (0.1 s of a sentence).
let renderLater: ReturnType<typeof setTimeout> | null = null;
const renderSoon = () => { if (!renderLater) renderLater = setTimeout(() => { renderLater = null; render(); }, 250); };
// What happened, for the debug file (Juno's page, Debug): the messages, how late they were dealt
// with, the microphone's pieces a half second at a time.
const trace: string[] = [];
const traced = (line: string) => { trace.push(`${(performance.now() / 1000).toFixed(3)}  ${line}`); if (trace.length > 1500) trace.splice(0, 300); saveLog(); };
// Juno's state as it changes, with the memory iOS still lets the app take (it closes the app at 0).
/** Juno's page: its sign moving as it listens or thinks, and whether it can be used — and if not, why. */
const junoShown = () => {
  const g = document.getElementById("juno-glyph"), st = document.getElementById("juno-state"), why = document.getElementById("juno-why");
  if (!g || !st || !why) return;
  const lack = missing("speech") ?? missing("chat");
  const s = juno.state as string;
  const now = s === "listening" ? "listening" : s === "sending" || s === "thinking" ? "thinking" : s === "answer" ? "answer" : lack ? "off" : "idle";
  g.dataset.state = now;
  st.textContent = t({ listening: "Listening", thinking: "Thinking", answer: "Answering", off: "Not ready yet", idle: "Ready" }[now]!);
  why.textContent = now === "off" ? lack! : "";
};
setInterval(junoShown, 2000);
let junoWas = "";
juno.onChange(() => {
  junoShown();
  if (juno.state === junoWas) return;
  junoWas = juno.state;
  const st = juno.state;
  GlyphNative.whisperStatus().then(w => traced(`juno ${st}, ${(w as any).memFree ?? "?"} MB free`)).catch(() => traced(`juno ${st}`));
});
let au = { n: 0, first: -1, last: -1, lag: 0, since: 0 };
const auFlush = () => { if (au.n) traced(`audio ×${au.n} seq ${au.first}-${au.last}, late by ≤${au.lag.toFixed(0)} ms (juno ${juno.state})`); au = { n: 0, first: -1, last: -1, lag: 0, since: performance.now() }; };
(globalThis as any).glyphTrace = trace;
// The last crash (the native side wrote what it was doing): into the log, and the debug file.
let lastCrash = "";
let armLog: (side: "L" | "R", bytes?: number) => Promise<string> = async () => "";
let armLogHead: (side: "L" | "R", bytes?: number) => Promise<string> = async () => "";
let lastStep = "";
GlyphNative.lastCrash().then(r => {
  lastStep = r.step ?? "";
  if (r.text) { lastCrash = r.text; log(`the app had crashed: ${r.text.split("\n")[0]}`); }
  // The last run ended inside a native step (no "done"): closed there (iOS, or a crash).
  if (lastStep && !/done$/.test(lastStep)) log(`the last run ended during: ${lastStep}`);
}).catch(() => {});
function traceTail(): string[] { return trace.slice(-60).map(t => `trace ${t}`); }
const incoming = (m: Uint8Array): void => {
  if (m[0] === L2.VIEW) return lens.view(m.subarray(1)); // what the lenses show: the app's lens
  if (m[0] === L2.FRAME) return; // pixels: not asked for any more
  const came = performance.now();
  if (m[0] !== L2.AUDIO) traced(`in 0x${m[0].toString(16)}${m.length > 1 ? ` ${m[1]}` : ""} (${m.length} B)`);
  inbox = inbox.then(() => {
    const lag = performance.now() - came;
    if (m[0] === L2.AUDIO) {
      if (au.first < 0) au.first = m[1];
      au.last = m[1]; au.n++; au.lag = Math.max(au.lag, lag);
      if (performance.now() - au.since > 500) auFlush();
    } else {
      if (au.n) auFlush();
      if (lag > 100) traced(`  dealt with ${lag.toFixed(0)} ms late`);
    }
    return glasses.received(m);
  }).catch(e => log(`message: ${(e as Error).message}`)).then(() => { if (m[0] !== L2.AUDIO) renderSoon(); });
};
pair.onMessage = incoming;

// ── what the lenses show: the app's own lens (glyphOS in WebAssembly, following the glasses) ──

const lens = new Lens($("#mirror") as HTMLCanvasElement);
lens.onLive = () => $("#mirror").parentElement!.classList.add("live");
const lensReady = lens.load().then(() => lens.keepTicking()).catch(e => log(`lens: ${(e as Error).message}`));

// ── the glasses on the phone ──────────────────────────────────────────────────
// No glasses at hand: the app's lens is the glasses (glyphOS itself, in WebAssembly, as the right
// arm runs it). The apps, the Home and Juno work on it as on the real ones; the bars under it are
// its touch bars. The real glasses connecting take over.
let onPhone = false;
const usable = () => pair.ready || onPhone;
const phoneMic = new PhoneMic();
function phoneGlasses(on: boolean): void {
  if (on === onPhone) return;
  onPhone = on;
  lens.master(on);
  $("#glasses-card").classList.toggle("on-phone", on);
  if (on) glasses.hello();
}
lens.onEvent = m => {
  if (!onPhone) return;
  // The right bar held and let go: Juno, heard by the phone's microphone.
  if (m[0] === L2.INPUT && (m[1] === 6 || m[1] === 7)) return void speakToJuno(m[1] === 6);
  incoming(m);
};

/** Juno through the phone's microphone: start, and at the stop what was said goes to it as written. */
let hearing = false;
async function speakToJuno(start: boolean): Promise<void> {
  const b = document.querySelector<HTMLButtonElement>("#ask-mic");
  if (start) {
    if (phoneMic.on) return;
    try { await phoneMic.start(); } catch (e) { return toast(`${t("The microphone")}: ${(e as Error).message}`); }
    b?.classList.add("live");
    if (b) b.textContent = t("Stop");
    return;
  }
  if (!phoneMic.on || hearing) return;
  hearing = true;
  b?.classList.remove("live");
  if (b) b.textContent = "…";
  try {
    const pcm = await phoneMic.stop();
    if (pcm.length < 4000) return; // a quarter of a second: nothing said
    const heard = await transcribe(pcm, config().ai.me || undefined);
    const text = heard.text.trim();
    if (!text) return toast(t("Nothing heard"));
    askFromPhone?.(text);
  } catch (e) {
    toast((e as Error).message);
  } finally {
    hearing = false;
    if (b) b.textContent = t("Speak");
  }
}
let askFromPhone: ((text: string) => void) | null = null;
pair.onSent = m => lens.host(m);
(window as any).glyphLens = lens; // for looking into it (Safari's inspector)

function mirror(on: boolean): void {
  if (!pair.arms.R?.connected) return;
  pair.arms.R.send(Uint8Array.of(L2.MIRROR, on ? 1 : 0)).catch(() => {});
}
pair.onChange = () => {
  // An arm (re)connected: both get the hello, the tabs, the time and the Dashboard again.
  if (pair.ready) {
    phoneGlasses(false); // the real ones: the app's lens follows them again
    glasses.hello();
    mirror(document.visibilityState === "visible");
  }
  if (!pair.ready && glasses.connected && !onPhone) glasses.lost();
  if (!pair.ready) phoneGlasses(true);
  render();
  if (pair.ready) refreshInfo();
};

await glasses.load();
dashboard.start();
void lensReady.then(() => { if (!pair.ready) phoneGlasses(true); });
// Every 20 s: the glasses know the app answers (Juno can work; crossed out on the lenses if not, firmware app_alive).
setInterval(() => glasses.tick(), 20_000);

// ── the glasses' state ────────────────────────────────────────────────────────

interface Info { version: string; battery: number; panel: number; on: boolean; tab: number; up: number; safe: boolean; touch: number; touches: number; tech?: ArmTech }
const info: Partial<Record<"L" | "R", Info>> = {};

function parseDiag(m: Uint8Array): Info {
  const v = new DataView(m.buffer, m.byteOffset, m.byteLength);
  // The version, then (0.44 on) a 0 and the technical numbers.
  const end = m.indexOf(0, 35);
  const version = new TextDecoder().decode(m.subarray(35, end < 0 ? m.length : end));
  const x = end >= 0 && m.length >= end + 11 ? end + 1 : -1;
  const s8 = (i: number) => (m[i] << 24) >> 24;
  const tech: ArmTech = {
    displayErr: s8(2), panelId: v.getUint16(3, true), imuErr: s8(6), headUp: !!m[8], screenOn: !!m[9],
    uptimeS: v.getUint32(12, true), frames: v.getUint32(16, true), touches: v.getUint16(20, true),
    gestures: v.getUint16(22, true), heapFreeKb: v.getUint16(24, true), linkMessages: v.getUint16(27, true),
    touchChip: v.getUint32(31, true),
    ...(x > 0 ? { frameMs: v.getUint16(x, true) / 100, synced: !!m[x + 2], rttMs: m[x + 3], intervalMs: v.getUint16(x + 4, true) * 1.25,
      micLost: v.getUint16(x + 6, true), micOn: !!m[x + 8], phoneLink: !!m[x + 9] } : {}),
  };
  return {
    tech,
    version: version.replace(" SAFE MODE", ""),
    safe: version.includes("SAFE MODE"),
    panel: v.getUint16(3, true),
    on: !!m[9],
    tab: m[10],
    up: v.getUint32(12, true),
    battery: m[26],
    touch: (m[5] << 24) >> 24, // the touch bar: 0 fine, an error otherwise
    touches: v.getUint16(20, true),
  };
}

// Juno's "funziona tutto?": each arm as it is now (asked again), the app, the glyphOS it expects.
setStatusSource(async () => {
  await refreshInfo().catch(() => {});
  const arm = (side: "L" | "R") => {
    const i = info[side];
    const connected = !!pair.arms[side]?.connected;
    return i && connected
      ? { connected, version: i.version, battery: i.battery === 255 ? undefined : i.battery, touchErr: i.touch, panelOk: i.panel === 0x4010, safe: i.safe, tech: i.tech }
      : { connected };
  };
  return { connected: pair.ready, arms: { L: arm("L"), R: arm("R") }, app: __APP_VERSION__, os: __OS_VERSION__ };
});

async function refreshInfo(): Promise<void> {
  for (const arm of Object.values(pair.arms) as Arm[]) {
    if (!arm.connected) continue;
    try {
      info[arm.side] = parseDiag(await arm.ask(Uint8Array.of(0x10), 0x90));
    } catch (e) {
      log((e as Error).message);
    }
  }
  render();
}

// ── pages ─────────────────────────────────────────────────────────────────────

declare const __OS_VERSION__: string, __APP_VERSION__: string;

/** A line drawing for each app (24 px box, stroked in the lenses' green). */
const ICONS: Record<string, string> = {
  Dashboard: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M7 15V11M11 15V9M15 15v-3"/>',
  // Juno: a lens with three bars of sound in it (the same sign, alive, on the glasses' panel).
  Juno: '<path d="M19.6 7.2A9.2 9.2 0 1 0 19.6 16.8"/><path d="M8.4 10v4M12 7.2v9.6M15.6 9.2v5.6M19.6 10.8v2.4"/>',
  Navigator: '<path d="M4 11l16-7-7 16-2-7z"/>',
  Translate: '<path d="M4 6h9M8.5 4v2M6 6c.8 3 3 5.5 6 7M11 6c-.8 3-3 5.5-6 7"/><path d="M13 20l4-9 4 9M14.5 17h5"/>',
  Captions: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M7 11.5h4M13.5 11.5H17M7 15h7M16.5 15h.5"/>',
  Notes: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 12h7M9 16h5"/>',
  Timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M10 2h4"/>',
  Notifications: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z"/><path d="M10 20.5h4"/>',
  Weather: '<circle cx="7" cy="7" r="2.6"/><path d="M7 1.6v1.3M1.6 7h1.3M3.2 3.2l.9.9M10.8 3.2l-.9.9M3.2 10.8l.9-.9"/><path d="M11 20h7.5a3.5 3.5 0 0 0 .2-7 4.8 4.8 0 0 0-9 1.3A2.9 2.9 0 0 0 11 20z"/>',
  Hello: '<path d="M7 12V6.5a1.5 1.5 0 013 0V11M10 10V5a1.5 1.5 0 013 0v6M13 10.5V6.5a1.5 1.5 0 013 0V13M16 11.5a1.5 1.5 0 013 0V14a7 7 0 01-7 7c-2.5 0-4-1-5.5-3L4 14.5a1.5 1.5 0 012.3-1.9L7 13.5"/>',
  Music: '<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
  News: '<rect x="4" y="5" width="16" height="14" rx="2.5"/><path d="M8 9.5h8M8 13h8M8 16.5h5"/>',
  Stocks: '<path d="M4 19.5h16"/><path d="M5 15l4.5-4.5 3.5 3 6-6.5"/><path d="M15 7h4v4"/>',
  Mac: '<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20"/>',
  Teleprompter: '<rect x="4" y="4" width="16" height="12" rx="2.5"/><path d="M8 8h8M8 12h5M9 20l3-4 3 4"/>',
};
const ABOUT: Record<string, string> = {
  Juno: "Juno is glyphOS's own assistant, over everything: hold the right touch bar anywhere (the Dashboard, a page, an app) and speak; let go and it answers in a panel at the bottom of the lenses (a tap: the next page; a double tap: away). It runs glyphOS: apps, the weather, timers, notes and mails, the way somewhere, the stocks it follows, the news feeds, the Dashboard's widgets; it searches the web for the rest. Or write to it here.",
  Translate: "The translator. Whatever language is spoken around you comes up on the lenses in yours, as subtitles, while it is being said. It starts by itself and never pauses. Double tap: a clean page.",
  Captions: "Live captions. What people around you say is written on the lenses while they say it, in their own language. It starts by itself when it opens. Double tap: a clean page.",
  Weather: "The weather in the city you pick here.",
  Notifications: "Every notification on hand, the newest first: the phone's (also those already there when the glasses connected), the timer's, the apps'. Tap the next one, double tap to read it. Cleared on the phone, gone here.",
  Teleprompter: "A teleprompter that follows your voice. Write your speech here, open it on the glasses and read it out loud: the text moves on as you speak.",
};
const icon = (name: string) =>
  `<svg viewBox="0 0 24 24">${ICONS[name] ?? `<text x="12" y="17" text-anchor="middle" font-size="15" fill="currentColor" stroke="none">${name[0]}</text>`}</svg>`;

let searching = false;
/** What an app's page does when it opens (fills in what it shows). */
const sheetHooks: Record<string, () => void> = {};
let sheetApp: { name: string; tab: number } | null = null;

function toast(text: string): void {
  const t = $("#toast");
  t.textContent = text;
  t.hidden = false;
  t.style.animation = "none";
  void t.offsetWidth;
  t.style.animation = "";
  clearTimeout((toast as any).timer);
  (toast as any).timer = setTimeout(() => (t.hidden = true), 2200);
}

/**
 * The app and both arms must run the same glyphOS (one version for all): otherwise the arms' link
 * or the app's messages may not match, and strange things happen. The glasses' versions when one
 * is not this app's (or the arms differ), "L 0.7.1, R 0.7.2" when they differ between them; "" if all match.
 */
function versionsOff(): string {
  const v = (side: "L" | "R") => (pair.arms[side]?.connected ? info[side]?.version : undefined);
  const L = v("L"), R = v("R");
  if ((!L || L === __APP_VERSION__) && (!R || R === __APP_VERSION__)) return "";
  return L && R && L !== R ? `L ${L}, R ${R}` : (L ?? R)!;
}

/** Said once for each difference: here on top, and on the lenses by Juno (a warning). */
let toldOff = "";
function updateNeeded(off: string): void {
  const box = $("#update-needed");
  box.hidden = !off;
  if (!off) { toldOff = ""; return; }
  box.innerHTML = t("<b>Update needed.</b> The glasses run glyphOS {g}, this app {a}: they must be the same. On the Mac: <code>scripts/update.sh</code>.")
    .replace("{g}", off).replace("{a}", __APP_VERSION__);
  if (off === toldOff) return;
  toldOff = off;
  const said: Record<string, string> = {
    it: "Signore, serve un aggiornamento: occhiali {g}, app {a}. Devono avere la stessa versione: lo faccia dal Mac.",
    en: "An update is needed: glasses {g}, app {a}. They must be the same version: update from the Mac.",
    es: "Hace falta actualizar: gafas {g}, app {a}. Deben tener la misma versión: actualice desde el Mac.",
    fr: "Une mise à jour est nécessaire : lunettes {g}, app {a}. Elles doivent avoir la même version : faites-la depuis le Mac.",
    de: "Ein Update ist nötig: Brille {g}, App {a}. Sie müssen dieselbe Version haben: bitte vom Mac aus aktualisieren.",
    pt: "É preciso atualizar: óculos {g}, app {a}. Devem ter a mesma versão: atualize a partir do Mac.",
  };
  const l = config().ai.me || "it";
  // A moment after connecting: the glasses' own hello screen first.
  setTimeout(() => {
    if (versionsOff() === off) juno.warn((said[l] ?? said.en).replace("{g}", off).replace("{a}", __APP_VERSION__));
  }, 3000);
  traced(`versions differ: glasses ${off}, app ${__APP_VERSION__}`);
}

function render(): void {
  // The two arms: a battery each.
  const battery = (pct: number | null) => {
    const w = pct == null ? 0 : Math.max(1, Math.round((pct / 100) * 16));
    return `<svg viewBox="0 0 24 12"><rect x="0.75" y="0.75" width="19.5" height="10.5" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.5"/>` +
      `<rect x="21.5" y="4" width="2" height="4" rx="1" fill="currentColor"/><rect x="2.5" y="2.5" width="${w}" height="7" rx="1" fill="currentColor"/></svg>`;
  };
  $("#arms").innerHTML = (["L", "R"] as const).map(side => {
    const on = !!pair.arms[side]?.connected;
    const i = info[side];
    const pct = on && i && i.battery !== 255 ? i.battery : null;
    return `<div class="batt ${on ? "on" : searching ? "searching" : ""}">${side}${battery(pct)}${pct == null ? (on ? "" : "–") : pct + "%"}</div>`;
  }).join("");
  // The app's lens: both arms' batteries in its top bar.
  const pctOf = (side: "L" | "R") => { const i = info[side]; return pair.arms[side]?.connected && i && i.battery !== 255 ? i.battery : -1; };
  lens.batteries(pctOf("L"), pctOf("R"));
  const r = info.R ?? info.L;
  // One version: the glasses' only when it is not this app's (an update to do).
  const off = versionsOff();
  $("#versions").textContent = off ? `glyphOS ${__APP_VERSION__} · ${t("glasses")} ${off}` : `glyphOS ${__APP_VERSION__}`;
  updateNeeded(off);
  $("#status-line").textContent = pair.ready
    ? `${t("Connected")}${r?.safe ? ` · ${t("safe mode")}` : ""}${pair.arms.L?.connected ? "" : ` · ${t("right only")}`}`
    : searching ? "Looking for the glasses…" : onPhone ? "No glasses: the apps run here, on the phone" : "Glasses not connected";
  $("#connect").textContent = pair.ready ? "Disconnect" : searching ? "Looking…" : "Connect";
  $<HTMLButtonElement>("#connect").className = `${pair.ready ? "ghost" : "primary"} wide`;

  // The apps: the Dashboard (the glasses' Home) first.
  // Juno: its page here (chat, memory, audio); not an app on the glasses (the right bar held, anywhere).
  // (The Home is not an app: "Customize the Home", in the glasses' card, sets what it shows.)
  const apps = [{ name: "Juno", tab: -1 }, ...glasses.appNames.map((name, k) => ({ name, tab: k + 1 }))];
  $("#apps").innerHTML = apps.map(a =>
    `<button class="tile ${usable() && a.tab > 0 && glasses.currentTab === a.tab ? "open" : ""}" data-on="${t("on the lenses")}" data-tab="${a.tab}" data-name="${a.name}">${icon(a.name)}<span>${a.name}</span></button>`).join("");
  // The app's page open on the phone while that app is on the lenses: its button closes it.
  if (sheetApp) $("#sheet-open").textContent = t(usable() && sheetApp.tab > 0 && glasses.currentTab === sheetApp.tab ? "Close on the glasses" : "Open on the glasses");
  for (const b of document.querySelectorAll<HTMLButtonElement>("#apps .tile")) {
    b.onclick = () => openSheet(b.dataset.name!, Number(b.dataset.tab));
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>(".needs-glasses")) b.disabled = !pair.ready;
  for (const b of document.querySelectorAll<HTMLButtonElement>(".bars .bar")) b.disabled = !usable();
  $<HTMLButtonElement>("#sheet-open").disabled = !usable();

  // Settings: what the glasses are.
  const row = (k: string, v: string) => `<dt>${k}</dt><dd>${v}</dd>`;
  $("#about").innerHTML = `<dl class="kv">${[
    row("glyphOS", __APP_VERSION__),
    ...(["L", "R"] as const).flatMap(side => {
      const i = info[side];
      const name = side === "L" ? "Left temple" : "Right temple";
      return i ? [row(name, `glyphOS ${i.version} · ${i.battery === 255 ? "–" : i.battery + "%"} · panel ${i.panel === 0x4010 ? "ok" : "0x" + i.panel.toString(16)} · touch ${i.touch ? `err ${i.touch}` : `ok (${i.touches})`}`)]
        : [row(name, pair.arms[side]?.connected ? "connected" : "not connected")];
    }),
  ].join("")}</dl>`;
}

/** An app's sheet: its settings, if it has any, and "open on the glasses". */
function openSheet(name: string, tab: number): void {
  sheetApp = { name, tab };
  $("#sheet-title").textContent = name;
  let panel = false;
  for (const sec of document.querySelectorAll<HTMLElement>("#sheet section[data-panel]")) {
    const mine = sec.dataset.panel === name;
    panel ||= mine;
    sec.hidden = !mine;
  }
  const about = $<HTMLElement>('#sheet section[data-panel="*"]');
  about.hidden = panel;
  $("#sheet-about").textContent = ABOUT[name] ?? "";
  if (!panel && !ABOUT[name] && usable()) {
    // Nothing to set: straight to the glasses — or, tapped while it is on them, away from them.
    sheetApp = null;
    return glasses.currentTab === tab && tab > 0 ? closeOnGlasses(name) : openOnGlasses(name, tab);
  }
  $("#sheet").hidden = false;
  $<HTMLButtonElement>("#sheet-open").hidden = tab <= 0;
  $("#sheet-open").textContent = t(usable() && tab > 0 && glasses.currentTab === tab ? "Close on the glasses" : "Open on the glasses");
  sheetHooks[name]?.();
  if (name === "Navigator") {
    navigation.locate();
    (window as any).glyphNavMap?.show();
  }
}

function openOnGlasses(name: string, tab: number): void {
  if (!usable()) return toast("Connect the glasses first");
  pair.send(Uint8Array.of(L2.SELECT, tab));
  toast(`${t(name)} ${t("on the lenses")}`);
  setTimeout(render, 300);
}

/** The app on the lenses closed from the phone: the glasses go back to their Home. */
function closeOnGlasses(name: string): void {
  if (!usable()) return toast("Connect the glasses first");
  pair.send(Uint8Array.of(L2.SELECT, 0));
  toast(`${t(name)}: ${t("closed on the glasses")}`);
  setTimeout(render, 300);
}

function closeAll(): void {
  $("#sheet").hidden = true;
  $("#settings").hidden = true;
}

function splash(ready: Promise<unknown>): void {
  $("#splash-ver").innerHTML = `glyphOS <b>${__APP_VERSION__}</b>`;
  const el = $("#splash");
  // The end: the splash fades out while the app fades in (no folding away).
  document.body.classList.add("booting");
  // A finger on the splash moves nothing (the page under it, its scroll bar).
  const still = (e: Event) => e.preventDefault();
  el.addEventListener("touchmove", still, { passive: false });
  document.addEventListener("touchmove", still, { passive: false });
  // It stays up until everything the app needs is here: the user is let in to something that
  // works, not to an app that cannot hear or answer for the next twenty minutes.
  void (async () => {
    await new Promise(r => setTimeout(r, 3300));
    await ready;
    el.classList.add("gone");
    document.body.classList.remove("booting");
    document.removeEventListener("touchmove", still);
    setTimeout(() => el.remove(), 700);
  })();
}

// One touch-bar gesture from the phone: the right arm decides for both ([0x12, gesture, side],
// firmware/src/server.c). The main screen's buttons and the ring (ring.ts, via initRing) send
// through this: 1 tap, 2 double tap, 3 hold, 4 let go; side 1 is the left bar.
function sendBar(g: number, side: number): void {
  if (onPhone) return lens.gesture(g, side === 1); // the glasses on the phone: its own bars
  const arm = pair.arms.R?.connected ? pair.arms.R : null;
  if (!arm) return toast(t("Connect the glasses first"));
  arm.send(Uint8Array.of(0x12, g, side));
  log(`bar ${side ? "L" : "R"} from the phone: ${["", "tap", "double tap", "hold", "let go"][g]}`);
}

// The glasses' screen, from the phone ([0x11, on], firmware/src/server.c): the main screen's
// wake/sleep buttons and the ring (its triple tap turns it off, a touch on the ring wakes it).
function sendScreen(on: boolean): void {
  const arm = pair.arms.R?.connected ? pair.arms.R : null;
  if (!arm) return;
  arm.send(Uint8Array.of(0x11, on ? 1 : 0));
  log(`screen ${on ? "on" : "off"}, from the phone`);
}

async function setup(): Promise<void> {
  // Resolved once the phone has all it needs (or the user asked to go in regardless).
  let letIn: () => void = () => {};
  const ready = new Promise<void>(r => { letIn = r; });
  splash(ready);
  // The Home comes in as the splash goes: its cards and tiles one after the other (style.css).
  void ready.then(() => { const h = $("#home"); h.classList.add("entering"); setTimeout(() => h.classList.remove("entering"), 1400); });
  $("#open-settings").onclick = () => { $("#settings").hidden = false; render(); };
  for (const b of document.querySelectorAll<HTMLElement>("[data-close]")) b.onclick = closeAll;
  $("#sheet").onclick = e => { if (e.target === $("#sheet")) closeAll(); };
  $("#sheet-open").onclick = () => {
    if (sheetApp) (usable() && glasses.currentTab === sheetApp.tab && sheetApp.tab > 0 ? closeOnGlasses(sheetApp.name) : openOnGlasses(sheetApp.name, sheetApp.tab));
    closeAll();
  };
  $("#edit-home").onclick = () => openSheet("Dashboard", 0);
  $("#connect").onclick = () => connect();
  $("#wake").onclick = () => pair.arms.R?.send(Uint8Array.of(0x11, 1));
  $("#sleep").onclick = () => pair.arms.R?.send(Uint8Array.of(0x11, 0));

  // The touch bars, from the phone: as on the glasses (a tap, two, a hold and its let-go), told to
  // the right arm (it decides for both), with the side. Held: the long press at 550 ms, as the bar.
  for (const b of document.querySelectorAll<HTMLButtonElement>(".bars .bar")) {
    const side = Number(b.dataset.side);
    const send = (g: number) => sendBar(g, side);
    let holdTimer: ReturnType<typeof setTimeout> | null = null, tapTimer: ReturnType<typeof setTimeout> | null = null;
    let held = false, taps = 0;
    b.onpointerdown = e => {
      e.preventDefault();
      b.setPointerCapture(e.pointerId);
      b.classList.add("down");
      held = false;
      holdTimer = setTimeout(() => {
        held = true;
        b.classList.add("held");
        if (tapTimer) { clearTimeout(tapTimer); tapTimer = null; taps = 0; }
        navigator.vibrate?.(15);
        send(3);
      }, 550);
    };
    const up = () => {
      b.classList.remove("down", "held");
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
      if (held) { held = false; send(4); return; }
      taps++;
      if (tapTimer) clearTimeout(tapTimer);
      if (taps >= 2) { taps = 0; tapTimer = null; send(2); return; }
      tapTimer = setTimeout(() => { tapTimer = null; taps = 0; send(1); }, 250);
    };
    b.onpointerup = up;
    b.onpointercancel = () => { b.classList.remove("down", "held"); if (holdTimer) clearTimeout(holdTimer); if (held) { held = false; send(4); } };
  }
  $("#refresh").onclick = () => refreshInfo();

  // An arm's own log (over SMP, as scripts/glasses.sh log): the last few KB, to see what it did.
  armLog = async (side: "L" | "R", bytes = 6000): Promise<string> => {
    const arm = pair.arms[side];
    if (!arm?.connected) return "(not connected)";
    const first = await arm.smp(0, 64, 1, { from: 0 });
    let at = Math.max(0, Number(first.total) - bytes), text = "";
    for (let i = 0; i < 20; i++) {
      const r = await arm.smp(0, 64, 1, { from: at });
      text += new TextDecoder().decode(new Uint8Array(r.t));
      at = Number(r.at) + r.t.length;
      if (!r.t.length || at >= Number(r.total)) break;
    }
    return text;
  };
  // Its start: the first lines it kept (the boot, when it is still there).
  armLogHead = async (side: "L" | "R", bytes = 6000): Promise<string> => {
    const arm = pair.arms[side];
    if (!arm?.connected) return "(not connected)";
    let at = 0, text = "";
    for (let i = 0; i < 20 && text.length < bytes; i++) {
      const r = await arm.smp(0, 64, 1, { from: at });
      text += new TextDecoder().decode(new Uint8Array(r.t));
      at = Number(r.at) + r.t.length;
      if (!r.t.length || at >= Number(r.total)) break;
    }
    return text.slice(0, bytes);
  };
  // Brightness: the right arm decides for both (0x07: 0..42, 255 automatic).
  const range = $<HTMLInputElement>("#bright"), auto = $<HTMLInputElement>("#bright-auto");
  const sendBright = () => pair.arms.R?.send(Uint8Array.of(0x07, auto.checked ? 255 : Number(range.value)));
  const fill = () => range.style.setProperty("--fill", `${(Number(range.value) / 42) * 100}%`);
  fill();
  range.oninput = () => { auto.checked = false; fill(); sendBright(); };
  auto.onchange = () => sendBright();

  // Head-up: the glasses show each step, and where the head is, live (0x31: 4 begin, 0 ahead, 1 up and saved).
  const cal = $("#cal-step");
  let step = -1; // -1 not started; 0 looking ahead; 1 looking up
  const calButton = $("#cal");
  $("#cal").onclick = async () => {
    const r = pair.arms.R;
    if (!r) return;
    try {
      if (step < 0) {
        await r.ask(Uint8Array.of(0x31, 4), 0x92);
        step = 0;
        cal.textContent = "On the glasses: look straight ahead, then tap here (or on the glasses).";
        calButton.textContent = "Looking ahead";
        return;
      }
      const m = await r.ask(Uint8Array.of(0x31, step), 0x92);
      if (!m[1]) {
        cal.textContent = step ? "Too close to ahead: look further up and try again." : "The sensor does not answer.";
        if (!step) { step = -1; calButton.textContent = "Start"; }
        return;
      }
      if (step === 0) {
        step = 1;
        cal.textContent = "Now look up where the Dashboard should open: the glasses show the degrees. Then tap.";
        calButton.textContent = "Save this angle";
      } else {
        step = -1;
        const span = m[3] | (m[4] << 8);
        cal.textContent = `${t("Saved: the Dashboard opens")} ${span}° ${t("up from looking ahead.")}`;
        calButton.textContent = "Again";
      }
    } catch (e) {
      cal.textContent = (e as Error).message;
    }
  };
  $("#cal-reset").onclick = () => pair.arms.R?.ask(Uint8Array.of(0x31, 2), 0x92).then(() => (cal.textContent = "The default angle."));

  // Notes: a list (find, open, new); one to edit, with its title, tags and text.
  let editingNote: number | null = null; // index, or -1 new
  const notesEsc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const showNotes = async () => {
    const all = parseNotes((await readText("notes")) ?? "");
    const q = $<HTMLInputElement>("#notes-find").value.trim();
    const shown = q ? findNotes(all, q) : all;
    $("#notes-list").innerHTML = shown.map(n => `<button class="note-card" data-k="${all.indexOf(n)}"><b>${notesEsc(n.title)}</b>` +
      `<small>${n.tags.length ? `<span class="tags">${n.tags.map(t => "#" + notesEsc(t)).join(" ")}</span> · ` : ""}${notesEsc(n.body.split("\n").find(l => l.trim()) ?? "")}</small></button>`).join("")
      || `<p class="dim">${q ? "Nothing found." : "No notes yet."}</p>`;
    for (const b of document.querySelectorAll<HTMLButtonElement>("#notes-list .note-card")) b.onclick = () => editNote(Number(b.dataset.k));
  };
  const editNote = async (k: number) => {
    const all = parseNotes((await readText("notes")) ?? "");
    const n = all[k] ?? { title: "", tags: [], body: "" };
    editingNote = all[k] ? k : -1;
    $<HTMLInputElement>("#note-title").value = n.title;
    $<HTMLInputElement>("#note-tags").value = n.tags.join(", ");
    $<HTMLTextAreaElement>("#note-body").value = n.body;
    $("#note-delete").hidden = editingNote < 0;
    $("#notes-list-card").hidden = true;
    $("#note-edit").hidden = false;
    if (editingNote < 0) $<HTMLInputElement>("#note-title").focus();
  };
  const backToNotes = () => { $("#note-edit").hidden = true; $("#notes-list-card").hidden = false; editingNote = null; showNotes(); };
  $("#note-new").onclick = () => editNote(-1);
  $("#note-back").onclick = backToNotes;
  $<HTMLInputElement>("#notes-find").oninput = () => showNotes();
  $("#note-save").onclick = async () => {
    const all = parseNotes((await readText("notes")) ?? "");
    const n = {
      title: $<HTMLInputElement>("#note-title").value.trim() || "Untitled",
      tags: $<HTMLInputElement>("#note-tags").value.split(/[,#]/).map(t => t.trim()).filter(Boolean),
      body: $<HTMLTextAreaElement>("#note-body").value,
    };
    if (editingNote !== null && editingNote >= 0 && all[editingNote]) all[editingNote] = n; else all.unshift(n);
    await writeText("notes", writeNotes(all));
    toast("Saved");
    backToNotes();
  };
  $("#note-delete").onclick = async () => {
    if (editingNote === null || editingNote < 0) return;
    if (!confirm("Delete this note?")) return;
    const all = parseNotes((await readText("notes")) ?? "");
    all.splice(editingNote, 1);
    await writeText("notes", writeNotes(all));
    backToNotes();
  };
  platform().watchText("notes", () => { if (editingNote === null) showNotes(); });
  showNotes();

  // A city: chosen from a list as you type (no free text), or where you are now.
  type City = { place: string; latitude: number; longitude: number };
  const cityPicker = (input: HTMLInputElement, pick: (c: City) => void) => {
    const list = document.createElement("ul");
    list.className = "suggest";
    list.hidden = true;
    input.after(list);
    input.autocomplete = "off";
    const here = document.createElement("button");
    here.className = "ghost chip-btn";
    here.textContent = t("Use where I am");
    list.after(here);
    let wait: ReturnType<typeof setTimeout> | null = null;
    const choose = (c: City) => { input.value = c.place; list.hidden = true; input.blur(); pick(c); };
    input.oninput = () => {
      if (wait) clearTimeout(wait);
      wait = setTimeout(async () => {
        const found = await cities(input.value, config().ai.me || "it").catch(() => []);
        list.innerHTML = found.map((c, k) => `<li data-k="${k}"><b>${c.place.replace(/</g, "&lt;")}</b><small>${c.detail.replace(/</g, "&lt;")}</small></li>`).join("");
        list.hidden = !found.length;
        for (const li of list.querySelectorAll<HTMLElement>("li")) li.onclick = () => choose(found[Number(li.dataset.k)]);
      }, 200);
    };
    input.onchange = null;
    here.onclick = async () => {
      navigation.locate();
      for (let i = 0; i < 40 && !navigation.here; i++) await new Promise(r => setTimeout(r, 250));
      const p = navigation.here;
      if (!p) return toast(t("Waiting for the GPS…"));
      const named = await placeAt(p.latitude, p.longitude).catch(() => null);
      choose({ place: named?.city || named?.name || "Here", latitude: p.latitude, longitude: p.longitude });
    };
  };

  // ── The Dashboard: a shape, widgets in its boxes and along the strip; each widget's settings
  // in a panel (tap it). Saved as it changes; the lens above shows it.
  const BUILT: [string, string][] = [["clock", "Clock"], ["calendar", "Next event"], ["notifications", "Notifications"],
    ["weather", "Weather"], ["stocks", "Stocks"], ["chart", "Chart"], ["news", "News"]];
  const NEWS = KNOWN_FEEDS;

  const dsh = () => config().dashboard ?? { strip: "ticker", chart: "" };
  const saveDash = async (patch: Record<string, unknown>) => {
    await saveSettings(patch as any);
    dashboard.refresh();
  };
  const seg = (sel: string, v: string) => {
    for (const b of document.querySelectorAll<HTMLButtonElement>(`${sel} button`)) b.classList.toggle("sel", b.dataset.v === v);
  };
  const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

  type Kind = string;
  const ICONS: Record<string, string> = {
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    calendar: '<rect x="4" y="5.5" width="16" height="14" rx="3"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>',
    notifications: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z"/><path d="M10 20.5h4"/>',
    weather: '<circle cx="7" cy="7" r="2.6"/><path d="M7 1.6v1.3M1.6 7h1.3M3.2 3.2l.9.9M10.8 3.2l-.9.9M3.2 10.8l.9-.9"/><path d="M11 20h7.5a3.5 3.5 0 0 0 .2-7 4.8 4.8 0 0 0-9 1.3A2.9 2.9 0 0 0 11 20z"/>',
    stocks: '<path d="M4 19.5h16"/><path d="M7 16v-4M12 16V7M17 16v-6"/>',
    chart: '<path d="M3.5 17l5-6 4 3.5 7.5-9"/><path d="M15.5 5.5H20V10"/>',
    news: '<rect x="4" y="5" width="16" height="14" rx="2.5"/><path d="M8 9.5h8M8 13h8M8 16.5h5"/>',
    text: '<path d="M5 6h14M12 6v13"/>',
    feed: '<path d="M5 19a1 1 0 1 0 0-.01M5 12a7 7 0 0 1 7 7M5 5a14 14 0 0 1 14 14"/>',
    stock: '<path d="M3.5 17l5-6 4 3.5 7.5-9"/>',
    countdown: '<path d="M7 3.5h10M7 20.5h10M8 3.5c0 5 8 5 8 8.5s-8 3.5-8 8.5M16 3.5c0 5-8 5-8 8.5"/>',
    web: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c3 3 3 14 0 17M12 3.5c-3 3-3 14 0 17"/>',
  };
  const widgets = () => config().widgets ?? [];
  const custom = (k: Kind) => widgets().find(w => w.id === k);
  const name = (k: Kind) => BUILT.find(([v]) => v === k)?.[1] ?? custom(k)?.label ?? k;
  const glyph = (k: Kind) => `<svg viewBox="0 0 24 24">${ICONS[k] ?? ICONS[custom(k)?.type ?? "text"] ?? ""}</svg>`;
  const allKinds = (): Kind[] => [...BUILT.map(([v]) => v), ...widgets().map(w => w.id)];

  // Shapes: the boxes, on the grid (x, y, w, h).
  type Box = [number, number, number, number];
  const SHAPES: Box[][] = [
    [[0, 0, 2, 2], [2, 0, 2, 1], [2, 1, 2, 1]],
    [[0, 0, 2, 2], [2, 0, 2, 2]],
    [[0, 0, 2, 1], [2, 0, 2, 1], [0, 1, 2, 1], [2, 1, 2, 1]],
    [[0, 0, 1, 1], [1, 0, 3, 1], [0, 1, 2, 1], [2, 1, 2, 1]],
    [[0, 0, 1, 1], [1, 0, 3, 1], [0, 1, 4, 1]],
    [[0, 0, 4, 1], [0, 1, 4, 1]],
  ];
  const places = (): DashPlace[] => {
    const d = dsh();
    if (d.places?.length) return d.places.map(p => ({ ...p }));
    const out: DashPlace[] = [{ kind: "clock", x: 0, y: 0, w: 2, h: 2 }];
    if (d.top && d.top !== "none") out.push({ kind: d.top, x: 2, y: 0, w: 2, h: 1 });
    if (d.bottom && d.bottom !== "none") out.push({ kind: d.bottom, x: 2, y: 1, w: 2, h: 1 });
    return out;
  };
  const startStrip = (): Kind[] => {
    const d = dsh();
    if (d.stripItems) return [...d.stripItems];
    return ({ ticker: ["stocks", "news"], stocks: ["stocks"], news: ["news"], none: [] } as Record<string, Kind[]>)[d.strip] ?? ["stocks", "news"];
  };
  let shape = 0;
  let filled: (Kind | null)[] = [];
  let strip: Kind[] = [];
  const saveLayout = () => saveDash({ dashboard: {
    ...dsh(), stripItems: [...strip],
    places: SHAPES[shape].flatMap(([x, y, w, h], i) => filled[i] ? [{ kind: filled[i]!, x, y, w, h }] : []),
  } });

  const shapes = $("#shapes"), slots = $("#slots"), stripEl = $("#strip"), tray = $("#tray");
  // Its label in the app's language (drawn by CSS from the attribute; set again on a change).
  const stripLabel = () => { stripEl.dataset.label = t("Bottom strip · scrolls"); };
  stripLabel();
  window.addEventListener("glyph-language", stripLabel);
  function layoutEditor(): void {
    const now = places();
    const key = (b: Box | DashPlace) => Array.isArray(b) ? b.join() : [b.x, b.y, b.w, b.h].join();
    shape = Math.max(0, SHAPES.findIndex(sh => now.every(p => sh.some(b => key(b) === key(p)))));
    filled = SHAPES[shape].map(b => now.find(p => key(p) === key(b))?.kind ?? null);
    strip = startStrip();
    shapes.innerHTML = SHAPES.map((sh, i) => `<button class="shape${i === shape ? " sel" : ""}" data-i="${i}" aria-label="Shape ${i + 1}"><svg viewBox="0 0 84 26">${
      sh.map(([x, y, w, h]) => `<rect x="${x * 21 + 1}" y="${y * 13 + 1}" width="${w * 21 - 2}" height="${h * 13 - 2}" rx="2.5"/>`).join("")}</svg></button>`).join("");
    for (const b of shapes.querySelectorAll<HTMLButtonElement>(".shape")) {
      b.onclick = () => {
        const i = Number(b.dataset.i);
        if (i === shape) return;
        const kept = filled.filter(Boolean) as Kind[];
        shape = i;
        filled = SHAPES[i].map((_, k) => kept[k] ?? null);
        for (const c of shapes.querySelectorAll(".shape")) c.classList.toggle("sel", c === b);
        drawLayout();
        saveLayout();
      };
    }
    drawLayout();
    previewReady.then(() => dashLens.stand(0));
  }

  const pill = (k: Kind, extra = "") => `<span class="pill" data-kind="${esc(k)}"${extra}>${glyph(k)}${esc(name(k))}</span>`;
  function drawLayout(): void {
    slots.innerHTML = SHAPES[shape].map(([x, y, w, h], i) => {
      const k = filled[i];
      const style = `left:calc(${x * 25}% + 3px);top:calc(${y * 50}% + 3px);width:calc(${w * 25}% - 6px);height:calc(${h * 50}% - 6px)`;
      return k
        ? `<div class="slot" data-slot="${i}" style="${style}">${glyph(k)}<span>${esc(name(k))}</span><button class="x" data-clear="${i}" aria-label="Remove">×</button></div>`
        : `<div class="slot empty" data-slot="${i}" style="${style}">Drop here</div>`;
    }).join("");
    stripEl.innerHTML = strip.length ? strip.map((k, i) => pill(k, ` data-strip="${i}"`)).join("") : `<span class="hint">Drag widgets here: they scroll along the bottom</span>`;
    tray.innerHTML = allKinds().filter(k => !filled.includes(k)).map(k => pill(k)).join("");
    for (const x of slots.querySelectorAll<HTMLButtonElement>("[data-clear]")) {
      x.onpointerdown = e => e.stopPropagation();
      x.onclick = () => { filled[Number(x.dataset.clear)] = null; drawLayout(); saveLayout(); };
    }
    for (const el of slots.querySelectorAll<HTMLElement>(".slot:not(.empty)")) {
      const i = Number(el.dataset.slot);
      el.onpointerdown = e => drag(e, el, filled[i]!, { slot: i });
    }
    for (const el of stripEl.querySelectorAll<HTMLElement>(".pill")) {
      el.onpointerdown = e => drag(e, el, el.dataset.kind!, { strip: Number(el.dataset.strip) });
    }
    for (const el of tray.querySelectorAll<HTMLElement>(".pill")) {
      el.onpointerdown = e => drag(e, el, el.dataset.kind!, {});
    }
  }

  // Drag: the widget follows the finger. On a box: it goes there (swapping with a box it came from).
  // On the strip: it scrolls there, where it lands among the others. Back on the widgets: it comes off.
  // A tap: its settings.
  function drag(e: PointerEvent, el: HTMLElement, kind: Kind, from: { slot?: number; strip?: number }): void {
    e.preventDefault();
    const x0 = e.clientX, y0 = e.clientY;
    let ghost: HTMLElement | null = null, over: Element | null = null, before: Element | null = null;
    const target = (x: number, y: number) => document.elementFromPoint(x, y)?.closest(".slot, .strip, .tray") ?? null;
    // Where in the strip: before the pill whose middle is past the finger (same row).
    const stripIndex = (x: number, y: number) => {
      const pills = [...stripEl.querySelectorAll<HTMLElement>(".pill")];
      for (let i = 0; i < pills.length; i++) {
        const r = pills[i].getBoundingClientRect();
        if (y < r.bottom && (y < r.top || x < r.left + r.width / 2)) return i;
      }
      return pills.length;
    };
    const move = (m: PointerEvent) => {
      if (!ghost) {
        if (Math.hypot(m.clientX - x0, m.clientY - y0) < 8) return;
        ghost = document.createElement("span");
        ghost.className = "pill ghost-drag";
        ghost.innerHTML = `${glyph(kind)}${esc(name(kind))}`;
        document.body.append(ghost);
        el.classList.add("lifted");
        navigator.vibrate?.(8);
      }
      ghost.style.left = `${m.clientX}px`;
      ghost.style.top = `${m.clientY}px`;
      const t = target(m.clientX, m.clientY);
      if (t !== over) {
        over?.classList.remove("over");
        over = t;
        over?.classList.add("over");
      }
      before?.classList.remove("before");
      before = t === stripEl ? stripEl.querySelectorAll(".pill")[stripIndex(m.clientX, m.clientY)] ?? null : null;
      before?.classList.add("before");
    };
    const up = (u: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      over?.classList.remove("over");
      before?.classList.remove("before");
      el.classList.remove("lifted");
      if (!ghost) {
        if (u.type === "pointerup") openEditor(kind);
        return;
      }
      ghost.remove();
      if (u.type !== "pointerup") return;
      const t = target(u.clientX, u.clientY);
      if (t === stripEl) {
        let at = stripIndex(u.clientX, u.clientY);
        const was = from.strip ?? strip.indexOf(kind);
        if (was >= 0) {
          strip.splice(was, 1);
          if (was < at) at--;
        }
        strip.splice(at, 0, kind);
      } else if (t?.classList.contains("slot")) {
        const to = Number((t as HTMLElement).dataset.slot);
        if (from.slot !== undefined) [filled[to], filled[from.slot]] = [filled[from.slot], filled[to]];
        else {
          const there = filled.indexOf(kind);
          if (there >= 0) filled[there] = null; // one box each
          filled[to] = kind;
        }
      } else if (from.strip !== undefined) {
        strip.splice(from.strip, 1); // out of the strip, anywhere else
      } else if (from.slot !== undefined && t === tray) {
        filled[from.slot] = null;
      } else return;
      drawLayout();
      saveLayout();
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  // ── a widget's settings: a panel from the bottom ──
  const editor = $("#editor"), editorBack = $("#editor-back"), editorBody = $("#editor-body"), editors = $("#editors");
  let editing: Kind | null = null; // a custom widget's id, or "new"
  const closeEditor = () => {
    for (const c of [...editorBody.children]) editors.append(c);
    editor.hidden = editorBack.hidden = true;
    editing = null;
  };
  $("#editor-done").onclick = closeEditor;
  editorBack.onclick = closeEditor;
  function openEditor(k: Kind): void {
    closeEditor();
    const isCustom = k === "new" || !!custom(k);
    const panel = editors.querySelector<HTMLElement>(`[data-edit="${isCustom ? "custom" : k}"]`);
    if (!panel) return;
    editing = k;
    $("#editor-title").textContent = k === "new" ? "New widget" : name(k);
    $("#editor-icon").innerHTML = k === "new" ? glyph("text") : glyph(k);
    editorBody.append(panel);
    editor.hidden = editorBack.hidden = false;
    if (k === "stocks" || k === "chart") chips();
    if (k === "news") newsPage();
    if (k === "weather") $("#weather-city").textContent = config().weather.place;
    if (isCustom) customForm(k === "new" ? null : custom(k)!);
  }
  $("#widget-new").onclick = () => {
    if (widgets().length >= 8) return toast("Eight of your own at most: delete one first");
    openEditor("new");
  };

  // Your own widget: what it shows, its name, and what it needs.
  const HINTS: Record<string, string> = {
    text: "Your words, as they are.",
    feed: "The latest headline of any RSS feed (a site, a blog, a podcast).",
    stock: "A price and its change today, in your currency.",
    countdown: "How long until a day: a trip, a birthday.",
    weather: "Now, and today's low and high, somewhere else.",
    web: "A value from any address: a JSON API (say where the value is), or a page's text. Checked every two minutes.",
  };
  let wType = "text";
  let wCity: City | null = null;
  const showType = (t: string) => {
    wType = t;
    seg("#w-type", t);
    for (const f of document.querySelectorAll<HTMLElement>(".w-f")) f.hidden = f.dataset.for !== t;
    $(".w-hint").textContent = HINTS[t] ?? "";
  };
  for (const b of document.querySelectorAll<HTMLButtonElement>("#w-type button")) b.onclick = () => showType(b.dataset.v!);
  const val = (id: string) => $<HTMLInputElement>(id).value.trim();
  function customForm(w: CustomWidget | null): void {
    showType(w?.type ?? "text");
    $<HTMLInputElement>("#w-label").value = w?.label ?? "";
    $<HTMLTextAreaElement>("#w-text").value = w?.text ?? "";
    $<HTMLInputElement>("#w-feed").value = w?.type === "feed" ? w.url ?? "" : "";
    $<HTMLInputElement>("#w-url").value = w?.type === "web" ? w.url ?? "" : "";
    $<HTMLInputElement>("#w-path").value = w?.path ?? "";
    $<HTMLInputElement>("#w-suffix").value = w?.suffix ?? "";
    $<HTMLInputElement>("#w-symbol").value = w?.symbol ?? "";
    $<HTMLInputElement>("#w-date").value = w?.date ?? "";
    $<HTMLInputElement>("#w-place").value = w?.place ?? "";
    $("#w-delete").hidden = !w;
  }
  cityPicker($<HTMLInputElement>("#w-place"), c => { wCity = c; });
  $("#w-save").onclick = async () => {
    const old = editing && editing !== "new" ? custom(editing) : undefined;
    const id = old?.id ?? "ABCDEFGH".split("").find(c => !widgets().some(w => w.id === c));
    if (!id) return toast("Eight of your own at most");
    const w: CustomWidget = { id, type: wType as CustomWidget["type"], label: val("#w-label") };
    if (wType === "text") w.text = $<HTMLTextAreaElement>("#w-text").value.trim();
    if (wType === "feed") w.url = val("#w-feed");
    if (wType === "web") { w.url = val("#w-url"); w.path = val("#w-path"); w.suffix = $<HTMLInputElement>("#w-suffix").value; }
    if (wType === "stock") w.symbol = val("#w-symbol").toUpperCase();
    if (wType === "countdown") w.date = val("#w-date");
    if (wType === "weather") {
      const g = wCity && wCity.place === val("#w-place") ? wCity : old?.place === val("#w-place") && old.latitude !== undefined
        ? { place: old.place!, latitude: old.latitude!, longitude: old.longitude! } : null;
      if (!g) return toast(t("City not found"));
      Object.assign(w, { place: g.place, latitude: g.latitude, longitude: g.longitude });
    }
    if ((wType === "feed" || wType === "web") && !/^https?:\/\//.test(w.url ?? "")) return toast("An address starting with https://");
    w.label ||= w.symbol || w.place || ({ text: "Note", feed: "Feed", countdown: "Countdown", web: "Value", stock: "Stock", weather: "Weather" } as Record<string, string>)[wType];
    await saveDash({ widgets: [...widgets().filter(x => x.id !== id), w].sort((a, b) => a.id.localeCompare(b.id)) });
    closeEditor();
    // New: straight into the first empty box (or the strip, if none).
    if (!old) {
      const k = filled.indexOf(null);
      if (k >= 0) filled[k] = id;
      else strip.push(id);
      saveLayout();
      toast(k >= 0 ? `${w.label}: on the Dashboard` : `${w.label}: in the strip`);
    }
    drawLayout();
  };
  $("#w-delete").onclick = async () => {
    if (!editing || editing === "new") return;
    const id = editing;
    filled = filled.map(k => (k === id ? null : k));
    strip = strip.filter(k => k !== id);
    await saveDash({ widgets: widgets().filter(w => w.id !== id) });
    saveLayout();
    closeEditor();
    drawLayout();
  };

  // ── the calendar: the iPhone's own calendars (Apple, Google, Outlook, TimeTree synced) ──
  function calendarCard(): void {
    const p = platform();
    const list = $("#cal-list"), button = $<HTMLButtonElement>("#cal-connect");
    if (!p.listCalendars) {
      button.hidden = true;
      $("#cal-state").textContent = "The calendar comes from the phone app (on the computer: .ics links in config.json).";
      return;
    }
    const show = async () => {
      const cals = await p.listCalendars!();
      const chosen = config().phoneCalendars ?? [];
      button.textContent = "Connected";
      button.classList.remove("primary");
      button.classList.add("ghost");
      list.innerHTML = cals.map(c => `<label class="switch"><input type="checkbox" data-id="${esc(c.id)}" ${!chosen.length || chosen.includes(c.id) ? "checked" : ""}><span></span>${esc(c.title)}</label>`).join("");
      for (const box of list.querySelectorAll<HTMLInputElement>("input")) {
        box.onchange = () => {
          const ids = [...list.querySelectorAll<HTMLInputElement>("input")].filter(b => b.checked).map(b => b.dataset.id!);
          saveDash({ phoneCalendar: true, phoneCalendars: ids.length === cals.length ? [] : ids });
        };
      }
    };
    button.onclick = async () => {
      try {
        await saveDash({ phoneCalendar: true, calendars: [] });
        await show();
      } catch (e) {
        toast(`${t("Calendar")}: ${(e as Error).message}`);
      }
    };
    if (config().phoneCalendar) show().catch(() => {});
  }

  // ── The apps own their things; the widgets pick from them ──
  // News: the app's feeds; its widget shows one. Stocks: the app's list; its widgets some of it.
  // Weather: the app's city. A widget's panel sends you to the app to change what it picks from.
  const feeds = () => newsFeeds();
  const saveFeeds = (list: Feed[]) => {
    // The widget's feed stays one of the app's: the first, if it was removed.
    const shown = list.some(f => f.url === config().news?.url) ? config().news : list[0] ?? { url: "", source: "" };
    return saveDash({ newsFeeds: list, news: shown }).then(newsPage);
  };
  let headlinesOf = "";
  async function showHeadlines(url: string): Promise<void> {
    headlinesOf = url;
    const f = feeds().find(x => x.url === url);
    $("#headlines-title").textContent = f ? f.source : t("Headlines");
    const box = $("#headlines");
    box.innerHTML = `<p class="dim">${t("Loading…")}</p>`;
    try {
      const items = (await headlines(url)).slice(0, 12);
      if (headlinesOf !== url) return;
      box.innerHTML = items.map((h, k) => `<button class="headline" data-k="${k}"><b>${esc(h.title)}</b>${h.date ? `<small>${h.date.toLocaleString(undefined, { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" })}</small>` : ""}</button>`).join("");
      for (const b of box.querySelectorAll<HTMLButtonElement>(".headline")) {
        b.onclick = () => { const h = items[Number(b.dataset.k)]; if (h.link) window.open(h.link, "_blank"); };
      }
    } catch (e) {
      if (headlinesOf === url) box.innerHTML = `<p class="dim">${esc(t("This feed does not answer"))}: ${esc((e as Error).message)}</p>`;
    }
  }
  function newsPage(): void {
    const list = feeds();
    $("#feeds").innerHTML = list.length ? list.map((f, k) =>
      `<div class="feed${f.url === headlinesOf ? " sel" : ""}" data-k="${k}"><span><b>${esc(f.source)}</b><small>${esc(f.url.replace(/^https?:\/\//, ""))}</small></span>` +
      `${f.url === config().news?.url ? `<em>${t("On the Dashboard")}</em>` : ""}<button data-del="${k}" aria-label="Remove">×</button></div>`).join("")
      : `<p class="dim">${t("No feeds yet: add one below.")}</p>`;
    for (const el of document.querySelectorAll<HTMLElement>("#feeds .feed")) {
      el.onclick = e => {
        const del = (e.target as HTMLElement).closest<HTMLElement>("[data-del]");
        if (del) return void saveFeeds(feeds().filter((_, k) => k !== Number(del.dataset.del)));
        showHeadlines(feeds()[Number(el.dataset.k)].url).then(newsPage);
      };
    }
    $<HTMLSelectElement>("#feed-preset").innerHTML = `<option value="">${t("A source…")}</option>` +
      NEWS.filter(([, url]) => !list.some(f => f.url === url)).map(([, url, nm]) => `<option value="${esc(url)}">${esc(nm)}</option>`).join("");
    // The widget's panel: which of them.
    $<HTMLSelectElement>("#news-pick").innerHTML = list.map(f => `<option value="${esc(f.url)}">${esc(f.source)}</option>`).join("");
    $<HTMLSelectElement>("#news-pick").value = config().news?.url ?? "";
    if (!headlinesOf && list[0]) void showHeadlines((list.find(f => f.url === config().news?.url) ?? list[0]).url);
  }
  const addFeed = (url: string, source?: string) => {
    url = url.trim();
    if (!/^https?:\/\//.test(url)) return toast(t("An address starting with https://"));
    if (feeds().some(f => f.url === url)) return;
    const preset = NEWS.find(([, u]) => u === url);
    void saveFeeds([...feeds(), { url, source: source ?? preset?.[0] ?? sourceOf(url) }]).then(() => showHeadlines(url)).then(newsPage);
  };
  $<HTMLSelectElement>("#feed-preset").onchange = () => {
    const v = $<HTMLSelectElement>("#feed-preset").value;
    if (v) addFeed(v);
  };
  $("#feed-add").onclick = () => { addFeed($<HTMLInputElement>("#feed-url").value); $<HTMLInputElement>("#feed-url").value = ""; };
  $<HTMLSelectElement>("#news-pick").onchange = () => {
    const f = feeds().find(x => x.url === $<HTMLSelectElement>("#news-pick").value);
    if (f) void saveDash({ news: f }).then(newsPage);
  };
  // Settings from before: the one feed becomes the app's first.
  if (!config().newsFeeds?.length && config().news?.url) void saveDash({ newsFeeds: [config().news] });

  async function stocksPage(): Promise<void> {
    const list = config().stocks;
    const box = $("#quotes");
    const row = (sym: string, k: number, right: string) =>
      `<div class="quote"><b>${esc(shortName(sym))}</b><small>${esc(sym)}</small><span>${right}</span><button data-k="${k}" aria-label="Remove">×</button></div>`;
    box.innerHTML = list.length ? list.map((sym, k) => row(sym, k, "…")).join("") : `<p class="dim">${t("No stocks yet: add one below.")}</p>`;
    const wire = () => {
      for (const b of box.querySelectorAll<HTMLButtonElement>("button[data-k]")) {
        b.onclick = () => saveDash({ stocks: config().stocks.filter((_, k) => k !== Number(b.dataset.k)), stocksShown: (config().stocksShown ?? []).filter(x => x !== list[Number(b.dataset.k)]) }).then(stocksPage);
      }
    };
    wire();
    const got = await Promise.all(list.map(sym => quote(sym).catch(() => null)));
    if (config().stocks.join() !== list.join()) return;
    box.innerHTML = list.map((sym, k) => {
      const q = got[k];
      return row(sym, k, q ? `${esc(money(q))} <i class="${q.change >= 0 ? "up" : "down"}">${pct(q.change)}</i>` : t("no data"));
    }).join("");
    wire();
    widgetPicks();
  }
  /** The Stocks and Chart widgets' panels: picks from the app's list. */
  const widgetPicks = () => {
    const stocks = config().stocks, shown = (config().stocksShown ?? []).filter(x => stocks.includes(x));
    $("#stock-pick").innerHTML = stocks.map(sym => `<button class="chip${shown.includes(sym) ? " sel" : ""}" data-s="${esc(sym)}">${esc(shortName(sym))}</button>`).join("") ||
      `<p class="dim">${t("No stocks yet: add one below.")}</p>`;
    for (const b of document.querySelectorAll<HTMLButtonElement>("#stock-pick button")) {
      b.onclick = () => {
        const cur = (config().stocksShown ?? []).filter(x => config().stocks.includes(x));
        const next = cur.includes(b.dataset.s!) ? cur.filter(x => x !== b.dataset.s) : [...cur, b.dataset.s!];
        saveDash({ stocksShown: next }).then(widgetPicks);
      };
    }
    const chart = $<HTMLSelectElement>("#dash-chart");
    chart.innerHTML = stocks.map(s => `<option value="${esc(s)}">${esc(shortName(s))}</option>`).join("");
    chart.value = dsh().chart && stocks.includes(dsh().chart!) ? dsh().chart! : stocks[0] ?? "";
  };
  const chips = widgetPicks;
  seg("#currency", config().currency ?? "EUR");
  widgetPicks();
  newsPage();
  $<HTMLSelectElement>("#dash-chart").onchange = () => saveDash({ dashboard: { ...dsh(), chart: $<HTMLSelectElement>("#dash-chart").value } });
  for (const b of document.querySelectorAll<HTMLButtonElement>("#currency button")) {
    b.onclick = () => { seg("#currency", b.dataset.v!); saveDash({ currency: b.dataset.v! }).then(stocksPage); };
  }
  layoutEditor();
  calendarCard();
  const addStock = async () => {
    const box = $<HTMLInputElement>("#stock-add");
    const typed = box.value.trim();
    if (!typed) return;
    // A ticker as the broker shows it, an ISIN or a name: the symbol the prices are under.
    box.disabled = true;
    const sym = await resolveSymbol(typed, quote).catch(() => null);
    box.disabled = false;
    if (!sym) return toast(`${typed}: ${t("not found")}`);
    box.value = "";
    if (config().stocks.includes(sym)) return;
    saveDash({ stocks: [...config().stocks, sym].slice(0, 12) }).then(stocksPage);
  };
  $("#stock-add-go").onclick = addStock;
  $<HTMLInputElement>("#stock-add").onkeydown = e => { if (e.key === "Enter") addStock(); };

  const weatherPage = async () => {
    const w = config().weather;
    $<HTMLInputElement>("#place").value = w.place;
    $("#weather-city").textContent = w.place;
    try {
      const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${w.latitude}&longitude=${w.longitude}&current=temperature_2m,weather_code&timezone=auto`);
      const j = await r.json();
      $("#weather-now").textContent = `${t("Now")}: ${Math.round(j.current.temperature_2m)}°, ${t(weatherWords(j.current.weather_code))}`;
    } catch { $("#weather-now").textContent = ""; }
  };
  void weatherPage();
  cityPicker($<HTMLInputElement>("#place"), async c => {
    await saveDash({ weather: c });
    toast(`${t("Weather")}: ${c.place}`);
    void weatherPage();
  });
  sheetHooks.News = () => { newsPage(); if (headlinesOf) void showHeadlines(headlinesOf); };
  sheetHooks.Stocks = () => void stocksPage();
  sheetHooks.Weather = () => void weatherPage();
  // The Teleprompter's speech: written here, read on the glasses (apps/teleprompter).
  const tpText = $<HTMLTextAreaElement>("#tp-text");
  const tpCount = () => { $("#tp-count").textContent = `${tpText.value.trim().split(/\s+/).filter(Boolean).length} ${t("words")}`; };
  sheetHooks.Teleprompter = () => void readText("teleprompter").then(v => { tpText.value = v ?? ""; tpCount(); });
  tpText.oninput = tpCount;
  $("#tp-save").onclick = async () => { await writeText("teleprompter", tpText.value); toast("Saved"); };
  // From a widget's panel to the app that owns what it shows.
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-goto]")) {
    b.onclick = () => {
      closeEditor();
      const name = b.dataset.goto!;
      openSheet(name, glasses.appNames.indexOf(name) + 1);
    };
  }

  // ── the assistant, typed ──
  const chatEl = $("#chat");
  // Which app answers: the version built (an old app left on the phone answered like the old one).
  $("#ask-build").textContent = `glyphOS ${__APP_VERSION__}`;
  const bubble = (cls: string, text: string) => {
    const el = document.createElement("div");
    el.className = cls;
    el.textContent = text;
    chatEl.append(el);
    chatEl.scrollTop = chatEl.scrollHeight;
    return el;
  };
  let waiting: HTMLElement | null = null;
  assistantLink.heard.add(turn => {
    if (waiting) { waiting.remove(); waiting = null; }
    if (!chatEl.lastElementChild || chatEl.lastElementChild.textContent !== turn.question) bubble("q", turn.question);
    const a = bubble(turn.error ? "a err" : "a", turn.answer);
    // What Juno drew (a list, a table, a chart, rings): drawn here too.
    if (turn.visual) a.insertAdjacentHTML("beforeend", visualHtml(turn.visual));
    // A mail drafted: its button (Mail opens with it, to check and send).
    if (turn.link) {
      const btn = document.createElement("a");
      btn.className = "chat-link";
      btn.href = turn.link.url;
      btn.textContent = turn.link.label;
      a.append(document.createElement("br"), btn);
    }
  });
  // Juno's memory: the last 30 days, searchable (words, tags); a tag tapped searches it.
  // The last thing Juno heard, as the glasses sent it: to hear whether the sound itself is cut.
  // One at a time: tapped again it starts over, where before each tap played another copy on top
  // of the ones already going.
  let playing: HTMLAudioElement | null = null;
  let playingUrl = "";
  const stopPlaying = () => {
    if (playing) { playing.pause(); playing.src = ""; playing = null; }
    if (playingUrl) { URL.revokeObjectURL(playingUrl); playingUrl = ""; }
  };
  $("#juno-play").onclick = () => {
    const pcm = juno.lastPcm;
    const info = $("#juno-audio");
    stopPlaying();
    if (!pcm) { info.textContent = t("Nothing heard yet."); return; }
    playingUrl = URL.createObjectURL(new Blob([wav(pcm)], { type: "audio/wav" }));
    const a = new Audio(playingUrl);
    playing = a;
    a.onended = () => { if (playing === a) stopPlaying(); };
    void a.play().catch(() => stopPlaying());
    audioInfo();
  };
  // What the last listening brought, kept up to date by itself (not only when played).
  let shownAt = 0;
  const audioInfo = () => {
    const pcm = juno.lastPcm;
    shownAt = lastAudio.at;
    $("#juno-audio").textContent = pcm ? `${(pcm.length / 16000).toLocaleString(undefined, { maximumFractionDigits: 1 })} s` + (lastAudio.at ? ` · ${t("lost on the way")}: ${lastAudio.lostPct}%` : "") : "";
  };
  setInterval(() => { if (lastAudio.at !== shownAt) audioInfo(); }, 1000);
  // Debug: everything that says where the voice stops, as a file to send.
  $("#juno-debug").onclick = async () => {
    const text = await debugText();
    const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
    try { await GlyphNative.shareFile({ data: toBase64(new TextEncoder().encode(text)), name: `glyphos-debug-${stamp}.txt` }); }
    catch (e) { toast((e as Error).message); }
  };
  // The same, copied (the button by Settings, on the home page): to paste it in a message.
  // A tap: the app's own log, at once — that is the one that says what went wrong, and it was a
  // minute of silence before anything was copied, which read as a dead button. Held: the arms'
  // own logs too, which is what takes the minute.
  let armsToo = false;
  const copyHold = (on: boolean) => { armsToo = on; };
  $("#copy-debug").onpointerdown = () => { const at = Date.now(); const h = setTimeout(() => copyHold(true), 600); const up = () => { clearTimeout(h); void at; document.removeEventListener("pointerup", up); }; document.addEventListener("pointerup", up); };
  $("#copy-debug").onclick = async () => {
    const withArms = armsToo;
    armsToo = false;
    if (withArms) toast(t("Reading the arms' logs…"));
    const text = await debugText(withArms);
    // Natively first (the page's clipboard refuses after the seconds the arms' logs take).
    try { await GlyphNative.copyText({ text }); toast(t("Debug log copied")); return; } catch { /* an older app: the page's */ }
    try { await navigator.clipboard.writeText(text); toast(t("Debug log copied")); }
    catch {
      const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
      await GlyphNative.shareFile({ data: toBase64(new TextEncoder().encode(text)), name: `glyphos-debug-${stamp}.txt` }).catch(e => toast((e as Error).message));
    }
  };
  async function debugText(withArms = true): Promise<string> {
    auFlush();
    // The arms' numbers now (not as they were at connecting: the touches since), and their own logs.
    await refreshInfo().catch(() => {});
    const armLogs: string[] = [];
    if (!withArms) armLogs.push("", "(the arms' own logs: hold the button to read them, it takes about a minute)");
    const within = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error(`no answer in ${ms / 1000} s`)), ms))]);
    for (const side of withArms ? (["R", "L"] as const) : ([] as const)) {
      // Its start (the boot: the touch bar's controller, the IMU), then its last 12 KB.
      const head = await within(armLogHead(side, 6000), 10000).catch(e => `(could not read it: ${(e as Error).message})`);
      const text = await within(armLog(side, 12000), 15000).catch(e => `(could not read it: ${(e as Error).message})`);
      armLogs.push("", `── ${side === "R" ? "right" : "left"} arm's own log: its start (first 6 KB kept) ──`, head || "(empty)",
        "", `── ${side === "R" ? "right" : "left"} arm's own log (last 12 KB) ──`, text || "(empty)");
    }
    // The touch bars at a glance: errors, touches counted, the controller's chip.
    const bars = (["L", "R"] as const).map(side => {
      const i = info[side];
      return i ? `${side}: touch ${i.touch ? `error ${i.touch}` : "ok"}, touches ${i.touches}, gestures ${i.tech?.gestures ?? "?"}, chip 0x${(i.tech?.touchChip ?? 0).toString(16)}`
        : `${side}: ${pair.arms[side]?.connected ? "no numbers" : "not connected"}`;
    });
    const w = await GlyphNative.whisperStatus().catch(() => null);
    const c = config().ai;
    const text = [
      `glyphOS ${__APP_VERSION__} debug, ${new Date().toISOString()}`,
      `arms: ${JSON.stringify(info)}`,
      `connected: L ${!!pair.arms.L?.connected} R ${!!pair.arms.R?.connected}`,
      `versions: app ${__APP_VERSION__}, L ${info.L?.version ?? "?"}, R ${info.R?.version ?? "?"}`,
      `touch bars: ${bars.join(" · ")}`,
      `juno: state ${juno.state}, last audio ${juno.lastPcm ? (juno.lastPcm.length / 16000).toFixed(2) + " s" : "none"}, ${JSON.stringify(lastAudio)}`,
      `whisper: ${JSON.stringify(w)}`,
      `settings: me ${c.me}, chat ${c.chat.provider}, speech ${c.speech.provider}`,
      `ua: ${navigator.userAgent}`,
      "", "── log (newest first) ──", ...logLines,
      "", "── trace (oldest first) ──", ...trace,
      "", "── the session before (newest first; after a crash: what led to it) ──", ...lastSession,
      "", "── the last crash (native) ──", lastCrash || "none noted (if the app closed, iOS may have closed it for memory)",
      `the last native step of the run before: ${lastStep || "none"}`,
      ...armLogs,
    ].join("\n");
    return text;
  }
  // The same audio as a file, to send (AirDrop, Messages): to hear it elsewhere, or to look into it.
  $("#juno-share").onclick = async () => {
    const pcm = juno.lastPcm;
    if (!pcm) { $("#juno-audio").textContent = t("Nothing heard yet."); return; }
    const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
    try { await GlyphNative.shareFile({ data: toBase64(wav(pcm)), name: `juno-${stamp}.wav` }); }
    catch (e) { toast((e as Error).message); }
  };
  const memList = $("#mem-list"), memQ = $<HTMLInputElement>("#mem-q");
  const escM = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const drawMemory = async () => {
    const found = await recall(memQ.value);
    memList.innerHTML = found.length ? found.slice(0, 60).map(x => `<div class="mem">
      <small>${new Date(x.at).toLocaleString(config().ai.me || "it", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</small>
      <div class="tags">${x.tags.map(t => `<button class="tag" data-t="${escM(t)}">#${escM(t)}</button>`).join("")}</div>
      <b>${escM(x.question)}</b><p>${escM(x.answer)}</p>${x.visual ? visualHtml(x.visual) : ""}</div>`).join("")
      : `<p class="dim">${t("Nothing yet.")}</p>`;
    for (const b of memList.querySelectorAll<HTMLButtonElement>(".tag")) b.onclick = () => { memQ.value = b.dataset.t!; void drawMemory(); };
  };
  memQ.oninput = () => void drawMemory();
  onMemory(() => void drawMemory());
  void drawMemory();

  $<HTMLFormElement>("#ask-form").onsubmit = e => {
    e.preventDefault();
    const input = $<HTMLInputElement>("#ask-text"), text = input.value.trim();
    if (!text) return;
    input.value = "";
    bubble("q", text);
    waiting = bubble("a wait", "…");
    // Juno answers here, and on the glasses when they are connected.
    assistantLink.ask?.(text);
  };
  // Said to the phone's microphone (the button here, or the right bar under the lens on the phone).
  askFromPhone = text => {
    bubble("q", text);
    waiting = bubble("a wait", "…");
    assistantLink.ask?.(text);
  };
  $("#ask-mic").onclick = () => void speakToJuno(!phoneMic.on);

  // Translate and Captions: the language they hear (automatic: whichever is spoken).
  for (const app of ["translate", "captions"] as const) {
    const sel = $<HTMLSelectElement>(`#hear-${app}`);
    sel.value = config().ai.hearFor?.[app] || "auto";
    sel.onchange = () => saveSettings({ ai: { ...config().ai, hearFor: { ...(config().ai.hearFor ?? {}), [app]: sel.value } } });
  }
  {
    const into = $<HTMLSelectElement>("#into-translate");
    into.value = config().ai.translateInto ?? "";
    into.onchange = () => saveSettings({ ai: { ...config().ai, translateInto: into.value || undefined } });
  }

  // The timer: any length, from here or from the assistant.
  const TIMER_PICKS = [1, 3, 5, 10, 15, 25, 30, 45, 60];
  $("#timer-picks").innerHTML = TIMER_PICKS.map(m => `<button class="ghost" data-m="${m}">${m}′</button>`).join("");
  const timerView = () => {
    const t = timer.state, s = Math.ceil(t.left / 1000);
    $("#timer-left").textContent = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
    $("#timer-state").textContent = t.done ? "Time's up" : t.running ? "Running" : t.left < t.total ? "Paused" : "Ready";
    $("#timer-pause").textContent = t.running ? "Pause" : t.left < t.total && !t.done ? "Resume" : "Start";
    for (const b of document.querySelectorAll<HTMLButtonElement>("#timer-picks button")) b.classList.toggle("sel", Number(b.dataset.m) * 60_000 === t.total);
  };
  timer.on(timerView);
  setInterval(() => timer.state.running && timerView(), 500);
  timerView();
  const startTimer = (min: number) => {
    timer.start(min * 60_000); // its countdown shows small at the top of the glasses
    timerView();
  };
  for (const b of document.querySelectorAll<HTMLButtonElement>("#timer-picks button")) b.onclick = () => startTimer(Number(b.dataset.m));
  $("#timer-go").onclick = () => {
    const m = Number($<HTMLInputElement>("#timer-min").value);
    if (m > 0) startTimer(m);
  };
  $("#timer-pause").onclick = () => (timer.state.running ? timer.pause() : timer.start());
  $("#timer-reset").onclick = () => timer.reset();

  // The navigator: where to (suggestions as you type), how, and the way on a map.
  let mode: Mode = "car";
  let chosen: Place | null = null;
  const navMap = new NavMap($("#nav-map"));
  navMap.start = [config().weather.longitude, config().weather.latitude];
  (window as any).glyphNavMap = navMap;
  const input = $<HTMLInputElement>("#nav-to"), list = $("#nav-suggest");
  // Or a tap on the map: there.
  // A tap on the map: that place, its ways; while going too (Go: the glasses go there instead).
  navMap.onPick = async (lat, lon) => {
    const named = await placeAt(lat, lon).catch(() => null);
    chosen = { name: named?.name || named?.city || `${lat.toFixed(4)}, ${lon.toFixed(4)}`, at: [lon, lat] };
    input.value = chosen.name;
    list.hidden = true;
    preview();
  };
  const fmtDist = (m: number) => (m >= 1000 ? (m / 1000).toFixed(m >= 10000 ? 0 : 1) + " km" : Math.round(m) + " m");
  const fmtTime = (s: number) => `${s >= 3600 ? Math.floor(s / 3600) + " h " : ""}${Math.max(1, Math.round((s % 3600) / 60))} min`;
  const escH = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  // The ways there (up to three): drawn on the map, listed under it; one chosen (tap a card or a line).
  let options: RouteOption[] = [];
  let pick = 0;
  let awaitingFix = false;
  const showOptions = () => {
    navMap.ways(options.map(o => o.line), pick, k => { pick = k; showOptions(); });
    $("#nav-routes").innerHTML = options.map((o, k) =>
      `<button class="route-opt${k === pick ? " sel" : ""}" data-k="${k}"><b>${fmtTime(o.duration)}</b><span>${fmtDist(o.distance)}</span>` +
      `<small>${k === 0 ? t("Fastest") : `+${fmtTime(Math.max(60, o.duration - options[0].duration))}`}${o.via ? ` · ${t("via")} ${escH(o.via)}` : ""}</small></button>`).join("");
    for (const b of document.querySelectorAll<HTMLButtonElement>("#nav-routes .route-opt")) {
      b.onclick = () => { pick = Number(b.dataset.k); showOptions(); };
    }
  };
  const preview = async () => {
    navMap.to(chosen?.at ?? null);
    navState();
    options = [];
    pick = 0;
    $("#nav-routes").innerHTML = "";
    const here = navigation.here;
    if (!chosen || !here) {
      // No fix yet: the ways as soon as there is one (navState below).
      awaitingFix = !!chosen && !here;
      if (awaitingFix) navigation.locate();
      $("#nav-route").textContent = awaitingFix ? t("Waiting for the GPS…") : "";
      return;
    }
    awaitingFix = false;
    $("#nav-route").textContent = t("Finding the ways…");
    try {
      options = await routeOptions(here, chosen.at, mode);
      $("#nav-route").textContent = options.length > 1 ? `${options.length} ${t("ways")}` : "";
      showOptions();
    } catch (e) {
      $("#nav-route").textContent = (e as Error).message;
    }
  };
  let looking: ReturnType<typeof setTimeout> | null = null;
  let asked = 0; // the newest search: an older answer coming late is dropped
  input.oninput = () => {
    chosen = null;
    if (looking) clearTimeout(looking);
    const mine = ++asked;
    looking = setTimeout(async () => {
      // Near where you are; before the GPS has a fix, near the Dashboard's city (not the world).
      const near = navigation.here ?? ({ latitude: config().weather.latitude, longitude: config().weather.longitude } as any);
      const typed = input.value;
      const found = await suggest(typed, near, config().ai.me || "it").catch(() => []);
      if (mine !== asked || chosen) return;
      list.innerHTML = found.map((p, k) => `<li data-k="${k}"><b>${escH(p.name)}</b>${p.detail ? `<small>${escH(p.detail)}</small>` : ""}</li>`).join("");
      list.hidden = !found.length;
      for (const li of list.querySelectorAll<HTMLElement>("li")) {
        li.onclick = async () => {
          asked++; // nothing more from this typing
          let pick = found[Number(li.dataset.k)];
          // A street, and a number was typed ("viale ranzoni 5"): that number on it, if the map has it.
          const num = /\b(\d+[a-z]?)\b/i.exec(typed)?.[1];
          if (num && !/\d/.test(pick.name)) {
            const exact = await suggest(`${pick.name} ${num}, ${pick.detail}`, near, "en").catch(() => []);
            const hit = exact.find(p => p.name.includes(num) || (p.detail ?? "").includes(num));
            pick = hit ? { ...hit, name: `${pick.name} ${num}` } : { ...pick, name: `${pick.name} ${num}` };
          }
          chosen = pick;
          input.value = chosen.name;
          list.hidden = true;
          input.blur();
          preview();
        };
      }
    }, 260);
  };
  for (const b of document.querySelectorAll<HTMLButtonElement>(".seg.modes button")) {
    b.onclick = () => {
      mode = b.dataset.mode as Mode;
      for (const x of document.querySelectorAll(".seg.modes button")) x.classList.toggle("sel", x === b);
      preview();
    };
  }
  // Going: what is left, and Stop; not going: the ways, and Go.
  const navState = () => {
    const n = navigation.state;
    if (n.position) navMap.here(n.position.latitude, n.position.longitude);
    if (awaitingFix && navigation.here) { awaitingFix = false; void preview(); }
    $("#nav-go").hidden = n.active && !chosen;
    $("#nav-stop").hidden = !n.active;
    $("#nav-live").hidden = !n.active;
    $("#nav-routes").hidden = n.active;
    if (n.active) {
      $("#nav-live-to").textContent = n.destination;
      const at = new Date(Date.now() + n.eta * 1000);
      $("#nav-live-left").textContent = n.arrived ? t("Arrived")
        : `${fmtDist(n.remaining)} · ${fmtTime(n.eta)} · ${t("arriving")} ${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")}`;
    }
    $("#nav-state").textContent = n.error || "";
  };
  navigation.on(navState);
  navState();
  $("#nav-go").onclick = async () => {
    const to = chosen ?? input.value.trim();
    if (!to) return;
    $("#nav-state").textContent = t("Finding the way...");
    glasses.open("Navigator"); // "Preparing your route" there, at once
    const said = await navigation.go(to, mode, pick).catch(e => (e as Error).message);
    if (!navigation.state.active) { $("#nav-state").textContent = said; return; }
    chosen = null;
    options = [];
    $("#nav-routes").innerHTML = "";
    $("#nav-route").textContent = "";
    navMap.way(navigation.path);
    navState();
    glasses.open("Navigator");
  };
  $("#nav-stop").onclick = () => { navigation.stop(); navMap.clear(); options = []; navState(); preview(); };

  // Saved places: chips under the search (a tap: there; held: remove), and "Save" for the place
  // chosen, or for where you are. The assistant knows them too: "portami a casa".
  const favs = () => config().places ?? [];
  const drawFavs = () => {
    const el = $("#nav-favs");
    el.innerHTML = favs().map((f, k) => `<button class="fav" data-k="${k}">★ ${escH(f.name)}</button>`).join("") +
      `<button class="fav add" id="nav-fav-add">＋ ${escH(t("Save place"))}</button>`;
    for (const b of el.querySelectorAll<HTMLButtonElement>(".fav[data-k]")) {
      const f = favs()[Number(b.dataset.k)];
      let held: ReturnType<typeof setTimeout> | null = null, wasHeld = false;
      b.onpointerdown = () => { wasHeld = false; held = setTimeout(() => { wasHeld = true; b.classList.add("del"); b.textContent = `✕ ${t("Remove")} ${f.name}?`; }, 550); };
      b.onpointerup = b.onpointerleave = () => { if (held) clearTimeout(held); held = null; };
      b.onclick = async () => {
        if (wasHeld) return;
        if (b.classList.contains("del")) {
          await saveSettings({ places: favs().filter(x => x !== f) });
          return drawFavs();
        }
        chosen = { name: f.name, detail: f.detail, at: f.at };
        input.value = f.name;
        list.hidden = true;
        void preview();
      };
    }
    $("#nav-fav-add").onclick = () => {
      const save = $("#nav-save");
      save.hidden = !save.hidden;
      $("#nav-save-what").textContent = chosen ? chosen.name : t("Where I am now");
    };
  };
  const saveFav = async (name: string) => {
    name = name.trim();
    if (!name) return;
    let place: { name: string; detail?: string; at: [number, number] };
    if (chosen) {
      place = { name, detail: chosen.detail ? `${chosen.name}, ${chosen.detail}` : chosen.name, at: chosen.at };
    } else {
      navigation.locate();
      for (let i = 0; i < 40 && !navigation.here; i++) await new Promise(r => setTimeout(r, 250));
      const p = navigation.here;
      if (!p) return toast(t("Waiting for the GPS…"));
      const named = await placeAt(p.latitude, p.longitude).catch(() => null);
      place = { name, detail: named?.name || named?.city || "", at: [p.longitude, p.latitude] };
    }
    // One place per name: "Casa" again moves it.
    const others = favs().filter(f => f.name.toLowerCase() !== name.toLowerCase());
    await saveSettings({ places: [...others, place] });
    $("#nav-save").hidden = true;
    $<HTMLInputElement>("#nav-save-name").value = "";
    drawFavs();
    toast(`${t("Saved")}: ${name}`);
  };
  for (const b of document.querySelectorAll<HTMLButtonElement>("#nav-save .seg button")) {
    b.onclick = () => saveFav(t(b.dataset.name!));
  }
  $("#nav-save-form").onsubmit = e => { e.preventDefault(); void saveFav($<HTMLInputElement>("#nav-save-name").value); };
  drawFavs();

  // Who answers and who listens.
  const ai = config().ai;
  const v = (id: string) => $<HTMLInputElement>(`#${id}`);
  v("chat-provider").value = ai.chat.provider;
  v("chat-url").value = ai.chat.url ?? "";
  v("chat-key").value = ai.chat.key ?? "";
  v("chat-model").value = ai.chat.model ?? "";
  v("speech-provider").value = ai.speech.provider;
  v("speech-url").value = ai.speech.url ?? "";
  v("speech-key").value = ai.speech.key ?? "";
  v("speech-model").value = ai.speech.model ?? "";
  v("to").value = ai.translateTo;
  $<HTMLSelectElement>("#me").value = ai.me || "it";
  // One language for all: the app's words, the assistant's (it listens and answers in it), the translator's.
  const langSel = $<HTMLSelectElement>("#lang");
  langSel.value = ai.me || "it";
  langSel.onchange = async () => {
    const l = langSel.value;
    $<HTMLSelectElement>("#me").value = l;
    v("to").value = l;
    await saveSettings({ ai: { ...config().ai, me: l, translateTo: l } });
    setLanguage(l);
    void glasses.languageChanged();
    dashLens.host(language());
    dashboard.refresh();
    toast(t("Saved"));
  };
  // The chat model on the phone: a preset, or any GGUF on Hugging Face by its name.
  const deviceModel = $<HTMLSelectElement>("#device-model");
  const modelName = $<HTMLInputElement>("#model-name");
  const saved = ai.chat.provider === "device" ? ai.chat.model : "";
  if (saved === GEMMA_4B && !localStorage.getItem("glyph.autoModel")) {
    // Once: the 4B alone becomes Automatic (the 1B for quick things, the 4B for the rest).
    localStorage.setItem("glyph.autoModel", "1");
    deviceModel.value = "auto";
    void saveSettings({ ai: { ...ai, chat: { ...ai.chat, model: "auto" } } });
  } else if (saved && [...deviceModel.options].some(o => o.value === saved)) deviceModel.value = saved;
  else if (saved && saved.includes("/")) { deviceModel.value = "custom"; modelName.value = saved; }
  else {
    // Gemma only (the small ones gave poor answers): an old choice (Qwen, Llama) becomes Gemma, automatic.
    deviceModel.value = deviceModel.options[0].value;
    if (saved) void saveSettings({ ai: { ...ai, chat: { ...ai.chat, model: deviceModel.value } } });
  }
  let resolved = deviceModel.value === "custom" ? modelName.value : deviceModel.value;
  /** "owner/repo" (or a link): the repo's Q4_K_M GGUF, as "owner/repo/file.gguf". */
  const resolve = async (name: string): Promise<string> => {
    let n = name.trim().replace(/^https:\/\/huggingface\.co\//, "").replace(/\/(resolve|blob)\/[^/]+\//, "/").replace(/\?.*$/, "");
    if (/\.gguf$/i.test(n)) return n;
    n = n.split("/").slice(0, 2).join("/");
    const r = await fetch(`https://huggingface.co/api/models/${n}`);
    if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? `${n} needs a login on Hugging Face: pick another (bartowski's copies are open)` : `${n}: not found on Hugging Face`);
    const files = ((await r.json()).siblings ?? []).map((f: any) => String(f.rfilename)).filter((f: string) => /\.gguf$/i.test(f) && !/mmproj/i.test(f));
    if (!files.length) throw new Error(`${n} has no GGUF file: look for its "-GGUF" version`);
    const pick = ["q4_k_m", "q4_0", "q4_k_s", "q5_k_m", "q8_0"].map(q => files.find((f: string) => f.toLowerCase().includes(q))).find(Boolean) ?? files[0];
    return `${n}/${pick}`;
  };
  const modelState = async () => {
    $<HTMLElement>(".custom-model").hidden = deviceModel.value !== "custom";
    resolved = deviceModel.value === "custom" ? modelName.value.trim() : deviceModel.value;
    if (deviceModel.value === "auto") {
      // Both Gemmas: the small one for quick things, the larger for the rest.
      const [big, small] = await Promise.all([AUTO_BIG, AUTO_SMALL].map(m => GlyphNative.available({ model: m }).catch(() => null)));
      const both = !!(big?.local && small?.local);
      if (config().ai.chat.provider === "device") setDeviceModel({ ready: !!big?.local, name: "Qwen 3.5" }); // the 4B is enough: quick things fall back to it
      $("#model-state").textContent = both
        ? t("Downloaded: it answers on this phone, with no network.")
        : `${t("Not downloaded yet")} (${[big?.local ? "" : "4B 3 GB", small?.local ? "" : "2B 1.4 GB"].filter(Boolean).join(" + ")}): ${t("it runs on the phone itself; download it once, on Wi-Fi.")}`;
      $("#model-dl").textContent = both ? "Delete" : "Download";
      ($("#model-dl") as HTMLButtonElement).dataset.state = both ? "delete" : "download";
      return;
    }
    const ready = !!resolved && (deviceModel.value !== "custom" || /\.gguf$/i.test(resolved));
    const a = ready ? await GlyphNative.available({ model: resolved }).catch(() => null) : null;
    if (!ready) {
      $("#model-state").textContent = "Type a model's name on Hugging Face (e.g. bartowski/Phi-4-mini-instruct-GGUF) and tap Download.";
      $("#model-dl").textContent = "Download";
      ($("#model-dl") as HTMLButtonElement).dataset.state = "download";
      return;
    }
    if (!a) {
      $("#model-state").textContent = "Not on this device.";
      return;
    }
    // Juno says it at once when the model it answers with is not on the phone.
    if (config().ai.chat.provider === "device") setDeviceModel({ ready: !!(a.local || a.apple), name: shortModel(resolved) });
    $("#model-state").textContent = a.local
      ? `${t("Downloaded: it answers on this phone, with no network.")}${a.apple ? ` ${t("(Apple Intelligence answers first.)")}` : ""}`
      : `${t("Not downloaded yet")}${a.localSize && a.localSize !== "?" ? ` (${a.localSize})` : ""}: ${t("it runs on the phone itself; download it once, on Wi-Fi.")}`;
    $("#model-dl").textContent = a.local ? "Delete" : "Download";
    ($("#model-dl") as HTMLButtonElement).dataset.state = a.local ? "delete" : "download";
  };
  deviceModel.onchange = modelState;
  modelName.onchange = modelState;
  GlyphNative.addListener("modelProgress", p => {
    $("#model-bar").hidden = false;
    ($("#model-bar").firstElementChild as HTMLElement).style.width = `${Math.round(p.fraction * 100)}%`;
    $("#model-state").textContent = `${t("Downloading…")} ${Math.round(p.fraction * 100)}%`;
  }).catch(() => {});
  $("#model-dl").onclick = async () => {
    const b = $("#model-dl") as HTMLButtonElement;
    b.disabled = true;
    try {
      if (deviceModel.value === "custom" && !/\.gguf$/i.test(modelName.value.trim())) {
        $("#model-state").textContent = "Looking it up on Hugging Face…";
        modelName.value = await resolve(modelName.value);
        resolved = modelName.value;
      }
      const all = deviceModel.value === "auto" ? [AUTO_BIG, AUTO_SMALL] : [resolved];
      if (b.dataset.state === "delete") for (const m of all) await GlyphNative.deleteModel({ model: m });
      else {
        for (const m of all) await GlyphNative.downloadModel({ model: m });
        // Downloaded: the one that answers from now on.
        await saveSettings({ ai: { ...config().ai, chat: { provider: "device", model: resolved } } });
        v("chat-provider").value = "device";
      }
      toast(b.dataset.state === "delete" ? "Model deleted" : "Model ready: it answers now");
    } catch (e) {
      toast((e as Error).message);
      $("#model-state").textContent = (e as Error).message;
    }
    b.disabled = false;
    $("#model-bar").hidden = true;
    modelState();
  };
  modelState();

  // Whisper on the phone: glyphOS's own speech recognition (every language, offline), downloaded once.
  let hasWhisperReady: boolean | null = null;
  let whisperPoll: ReturnType<typeof setTimeout> | null = null, whisperSeen = false;
  const said = (sel: string, text: string) => { if ($(sel).textContent !== text) $(sel).textContent = text; };
  const whisperState = async () => {
    // One loop at a time, however many times it is asked for.
    if (whisperPoll) { clearTimeout(whisperPoll); whisperPoll = null; }
    const w = await GlyphNative.whisperStatus().catch(() => null);
    // Not answered (the phone busy loading it): asked again, the box left as it is (never hidden:
    // only the service picked decides that, fields()).
    if (!w) {
      if (whisperSeen) whisperPoll = setTimeout(whisperState, 2000);
      else { ($("#whisper-state").closest(".for-device") as HTMLElement).hidden = true; setWhisper("none"); } // no Whisper here (not the iPhone)
      return;
    }
    whisperSeen = true;
    const was = hasWhisperReady;
    setWhisper(!w.downloaded ? "none" : w.ready ? "ready" : "preparing", w.seconds ?? 0, w.expected ?? 120, (w as any).stage ?? "");
    hasWhisperReady = !!w.ready;
    // Ready after waiting: Juno says so, on the glasses.
    if (w.ready && was === false && juno.toldToWait) {
      juno.toldToWait = false;
      const ready: Record<string, string> = { it: "Sono operativo, signore: tenga premuto e mi parli.", en: "At your service, sir: hold the bar and talk to me.", es: "A su servicio, señor: mantenga pulsado y hábleme.", fr: "À votre service, monsieur : maintenez la barre et parlez-moi.", de: "Zu Ihren Diensten, Sir: halten Sie die Leiste und sprechen Sie.", pt: "Ao seu dispor, senhor: mantenha premido e fale comigo." };
      juno.notice(ready[config().ai.me || "it"] ?? ready.en);
      toast(t("Whisper ready: it listens now"));
    }
    // Being loaded: a countdown, each second, until it is ready.
    const loading = w.downloaded && !w.ready; // a failed load is tried again by itself
    if (loading) whisperPoll = setTimeout(whisperState, 1000);
    // On the lenses, at the top right: Juno's sign while it gets ready, no time beside it.
    juno.waiting(loading ? 600 : 0);
    const stage = (w as any).stage ?? "";
    // What it is doing, with no seconds: every estimate shown was wrong.
    const wait = stage === "ane"
      ? t("Fitting the transcription to this phone's chip: once only after an update. Juno says when it is ready.")
      : t("Loading the transcription on this phone. Juno says when it is ready.");
    said("#whisper-state", w.downloaded
      ? w.ready ? t(w.langs ? "Whisper is on this phone: it hears Russian and English, with no network." : "Whisper is on this phone: it hears every language, with no network.")
        : wait
      : `${t("glyphOS's own speech recognition")}: ${w.name || "Whisper large-v3-turbo"} (${w.size}). ${t("Download it once, on Wi-Fi: until then Juno, Transcribe and Translate cannot hear.")}`);
    said("#whisper-dl", t(w.downloaded ? "Delete" : w.downloading ? "Downloading…" : "Download"));
    ($("#whisper-dl") as HTMLButtonElement).disabled = w.downloading;
    ($("#whisper-dl") as HTMLButtonElement).dataset.state = w.downloaded ? "delete" : "download";
  };
  GlyphNative.addListener("whisperProgress", p => {
    $("#whisper-bar").hidden = false;
    ($("#whisper-bar").firstElementChild as HTMLElement).style.width = `${Math.round(p.fraction * 100)}%`;
    // Downloaded: made ready as part of the download (one wait, not two).
    $("#whisper-state").textContent = p.fraction >= 1 ? t("Getting Whisper ready…") : `${t("Downloading…")} ${Math.round(p.fraction * 100)}%`;
  }).catch(() => {});
  $("#whisper-dl").onclick = async () => {
    const b = $("#whisper-dl") as HTMLButtonElement;
    b.disabled = true;
    try {
      if (b.dataset.state === "delete") await GlyphNative.whisperDelete();
      else {
        $("#whisper-state").textContent = t("Downloading…");
        await GlyphNative.whisperDownload();
        // Downloaded: the phone listens with it from now on.
        await saveSettings({ ai: { ...config().ai, speech: { ...config().ai.speech, provider: "device" } } });
        v("speech-provider").value = "device";
      }
      toast(t(b.dataset.state === "delete" ? "Whisper deleted" : "Whisper ready: it listens now"));
    } catch (e) {
      toast((e as Error).message);
    }
    b.disabled = false;
    $("#whisper-bar").hidden = true;
    whisperState();
  };
  whisperState();

  /**
   * Everything the phone needs to hear and answer, brought in by the app itself the first time:
   * Whisper, then the two models. Only on Wi-Fi (iOS holds the downloads back off it and waits),
   * in the background, in order, one at a time. The user is not asked and does not wait for it;
   * the settings still let them change or delete any of it.
   */
  // What the splash shows while it works. `frac` −1: no bar (a wait with no measure).
  // The bar alone, no words: it says there is something to wait for, and that is all it needs to
  // say. No way past it either — until this is done there is nothing to use.
  const box = $("#setup"), stepBar = $("#setup-fill");
  const stepText = $("#setup-what");
  let stepNow = "", showing = false, movedAt = Date.now();
  // What it is doing, and how far: a full bar with nothing beside it says nothing about whether it
  // is working or stuck, which is exactly how it felt.
  const paint = (frac: number) => {
    movedAt = Date.now();
    stepBar.style.width = frac >= 0 ? `${Math.round(Math.max(0, Math.min(1, frac)) * 100)}%` : "0%";
    stepText.textContent = stepNow + (frac >= 0 ? ` · ${Math.round(Math.max(0, Math.min(1, frac)) * 100)}%` : "");
  };
  // Not shown at all for a wait too short to notice: on a phone with everything already there,
  // the splash is the splash and nothing else appears under it.
  const showStep = (text: string, frac = -1) => {
    stepNow = text;
    if (!showing) { showing = true; setTimeout(() => { if (showing) box.hidden = false; }, 1200); }
    paint(frac);
  };
  const doneStep = () => { showing = false; box.hidden = true; };
  const withPercent = (frac: number) => { if (showing) paint(frac); };
  // Never locked out: nothing moving for three quarters of a minute and the app opens anyway, with
  // the rest going on behind it.
  const stalled = setInterval(() => {
    if (showing && Date.now() - movedAt > 45_000) { log("setting up: nothing moving: in anyway"); doneStep(); letIn(); }
  }, 5000);
  void GlyphNative.addListener("whisperProgress", p => withPercent(p.fraction)).catch(() => {});
  void GlyphNative.addListener("modelProgress", p => withPercent(p.fraction)).catch(() => {});

  const setUpItself = async () => {
    if (config().ai.speech.provider !== "device" && config().ai.chat.provider !== "device") { letIn(); return; }
    for (let round = 0; ; round++) {
      // Not while the user is downloading one themselves, and not over and over: once an hour is
      // plenty for a download iOS is holding back until Wi-Fi.
      if (round) await new Promise(r => setTimeout(r, 3600_000));
      try {
        const w = await GlyphNative.whisperStatus().catch(() => null);
        if (!w) { letIn(); return; } // not this phone (no Whisper here)
        const wantSpeech = config().ai.speech.provider === "device";
        const wantChat = config().ai.chat.provider === "device" && (config().ai.chat.model || "auto") === "auto";
        const toGet = (wantSpeech && !w.downloaded ? 1 : 0)
          + (wantChat ? (await Promise.all([AUTO_BIG, AUTO_SMALL].map(m => GlyphNative.available({ model: m }).catch(() => null))))
              .filter(a => a && !a.local).length : 0);
        // Nothing to fetch: in at once, and the chip's own wait is below.
        if (toGet && !(await GlyphNative.onWifi().then(r => r.value).catch(() => true))) {
          // Not over the phone's own data: this is gigabytes. The bar waits, empty, until Wi-Fi.
          showStep(t("Wi-Fi is needed: there is a lot to download"));
        }
        if (!w.downloaded && !w.downloading && wantSpeech) {
          log("setting up: downloading Whisper (Wi-Fi only)");
          showStep(t("Downloading what hears you"), 0);
          // Its sign on the lenses while it comes in: on a fresh install this is minutes, and
          // nothing said so (the countdown only starts once it is downloaded and loading).
          juno.working(true);
          try { await GlyphNative.whisperDownload({ wifiOnly: true }); } finally { juno.working(false); }
          log("setting up: Whisper ready");
          whisperState();
        }
        if (wantChat) {
          // The small one first: with it the app answers, and the larger one comes behind it.
          for (const m of [AUTO_SMALL, AUTO_BIG]) {
            const a = await GlyphNative.available({ model: m }).catch(() => null);
            if (a && !a.local) {
              log(`setting up: downloading ${shortModel(m)} (Wi-Fi only)`);
              showStep(t(m === AUTO_SMALL ? "Downloading the quick model" : "Downloading the model that knows more"), 0);
              juno.working(true);
              try { await GlyphNative.downloadModel({ model: m, wifiOnly: true }); } finally { juno.working(false); }
              log(`setting up: ${shortModel(m)} ready`);
              modelState();
            }
          }
        }
        // Nothing else is waited for here. The compiling for the chip and the loading of Whisper
        // are minutes in which the whole app works but Juno's ear, and holding them against the
        // door gave a bar that ran to 100%, dropped back to nought and round again, with no way
        // in. Juno says for itself that it cannot hear yet: on the glasses when the bar is held,
        // and here.
        localStorage.setItem("glyph.setUpOnce", "1");
        clearInterval(stalled);
        doneStep();
        letIn();
        return; // all of it here
      } catch (e) {
        // No Wi-Fi yet, or it was cut off: again later (iOS keeps what it downloaded). The app is
        // not held back for it: in, with what there is, and the rest arrives behind it.
        log(`setting up: ${(e as Error).message}`);
        doneStep();
        letIn();
      }
    }
  };
  void setUpItself();

  const fields = () => {
    for (const [sel, card] of [["chat-provider", 0], ["speech-provider", 1]] as const) {
      const p = v(sel).value, box = v(sel).closest(".card") as HTMLElement;
      void card;
      for (const e of box.querySelectorAll<HTMLElement>(".for-url, .for-key")) e.hidden = p !== "local";
      (box.querySelector(".for-model") as HTMLElement).hidden = p === "device";
      const dev = box.querySelector(".for-device") as HTMLElement | null;
      if (dev) dev.hidden = p !== "device";
    }
    for (const o of document.querySelectorAll<HTMLOptionElement>('option[value="device"]')) {
      o.disabled = o.parentElement!.id === "chat-provider" ? !native.chat : !native.speech;
    }
  };
  $("#device-note").textContent = native.chat ? "" : "This device has no model of its own.";
  v("chat-provider").onchange = fields;
  v("speech-provider").onchange = fields;
  fields();
  const saveAi = async () => {
    const chatProvider = v("chat-provider").value === "local" ? "local" as const : "device" as const;
    const speechProvider = v("speech-provider").value === "local" ? "local" as const : "device" as const;
    const k = config().ai.keys ?? {};
    const keys = {
      aircon: k.aircon,
    };
    if (chatProvider === "local" && !v("chat-url").value.trim()) { toast("Write your server's address"); return; }
    if (speechProvider === "local" && !v("speech-url").value.trim()) { toast("Write your server's address"); return; }
    await saveSettings({
      ai: {
        ...config().ai,
        chat: {
          provider: chatProvider,
          url: chatProvider === "local" ? v("chat-url").value.trim() : undefined,
          key: chatProvider === "local" ? v("chat-key").value.trim() || undefined : undefined,
          model: chatProvider === "device" ? resolved : v("chat-model").value.trim() || undefined,
        },
        speech: {
          provider: speechProvider,
          url: speechProvider === "local" ? v("speech-url").value.trim() : undefined,
          key: speechProvider === "local" ? v("speech-key").value.trim() || undefined : undefined,
          model: speechProvider === "local" ? v("speech-model").value.trim() || undefined : undefined,
          language: undefined, // found by itself
        },
        keys,
        translateTo: v("to").value || "it",
        search: "duckduckgo",
        speak: false,
        me: $<HTMLSelectElement>("#me").value,
      },
    });
    toast("Saved");
  };
  $("#ai-save").onclick = () => void saveAi();

  // Locked phone: on unless the user turns it off (the glasses are worn with the phone in a
  // pocket: the apps and the Dashboard have to keep going).
  const keep = v("keep");
  // The App Store's build has no such switch: it stays alive on the Bluetooth link alone (mobile.ts).
  (keep.closest("label") as HTMLElement).hidden = !canKeepRunning();
  keep.checked = canKeepRunning() && (await Preferences.get({ key: "keep" })).value !== "0";
  if (keep.checked) keepRunning(true).catch(e => log((e as Error).message));
  keep.onchange = async () => {
    await Preferences.set({ key: "keep", value: keep.checked ? "1" : "0" });
    await keepRunning(keep.checked).catch(e => log((e as Error).message));
  };

  // The phone's notifications on the Dashboard. Android: this app reads them. iPhone: it cannot,
  // so the right arm reads them itself (ANCS), once paired with the iPhone: the button asks for it.
  const ios = Capacitor.getPlatform() === "ios";
  const notif = async () => {
    if (ios) {
      const on = (await Preferences.get({ key: "ancs" })).value === "1";
      $("#notif-state").textContent = on
        ? "On: the right arm reads the iPhone's notifications (if the iPhone asked to pair, you accepted)."
        : "The right arm can read the iPhone's notifications: the iPhone asks once to pair them.";
      $("#notif-open").textContent = on ? "Pair again" : "Turn on";
      return;
    }
    try {
      const a = await GlyphNative.notificationAccess();
      $("#notif-state").textContent = a.granted ? "On: the phone's notifications go to the dashboard." : "Not allowed yet.";
      ($("#notif-open") as HTMLButtonElement).hidden = a.granted;
    } catch {
      ($("#notif-open") as HTMLButtonElement).hidden = true;
    }
  };
  $("#notif-open").onclick = async () => {
    if (ios) {
      if (!pair.arms.R?.connected) return log("Connect the glasses first");
      await pair.arms.R.send(Uint8Array.of(L2.ANCS, 1));
      await Preferences.set({ key: "ancs", value: "1" });
      notif();
    } else {
      GlyphNative.openNotificationSettings().then(() => setTimeout(notif, 1500));
    }
  };
  notif();

  // Android: the phone's notifications, those already in its list too; cleared there, gone here.
  GlyphNative.addListener("notification", n => dashboard.notify(n.app, n.title ? `${n.title}: ${n.text}` : n.text, n.key ? `and:${n.key}` : undefined)).catch(() => {});
  GlyphNative.addListener("notificationRemoved", n => dashboard.forget(`and:${n.key}`)).catch(() => {});
  if (Capacitor.getPlatform() === "android") GlyphNative.replayNotifications().catch(() => {});

  // Back from the background: the time, and the state, again.
  Cap.addListener("appStateChange", s => {
    // Left with a question in flight on the phone's own model: dropped, not left stuck on THINKING
    // with nothing else possible (and the memory it held, given back).
    if (!s.isActive) juno.leftScreen();
    mirror(s.isActive); // only while someone looks at it: it costs Bluetooth
    if (s.isActive && pair.ready) {
      glasses.tick();
      refreshInfo();
    }
  });

  render();
  try {
    await pair.init();
  } catch (e) {
    log(`Bluetooth: ${(e as Error).message}`);
  }
  connect();
}

async function connect(): Promise<void> {
  if (pair.ready) return pair.disconnect();
  if (searching) return;
  searching = true;
  render();
  try {
    await pair.find(12);
  } catch (e) {
    log(`Bluetooth: ${(e as Error).message}`);
  }
  searching = false;
  if (!pair.ready) toast("No glasses found: out of the case, and not connected to the Mac?");
  render();
}

setup();

// Кольцо: строит свою карточку под карточкой очков и подключается само, если кольцо уже связано.
// Что кольцо делает с очками — здесь: жесты кольца идут в тач-панели (sendBar), тройное
// нажатие выключает экран очков, касание кольца его будит (sendScreen — как кнопки Wake/Sleep).
initRing(log, { bar: (g, left) => sendBar(g, left ? 1 : 0), screen: sendScreen });
