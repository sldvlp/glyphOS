// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * glyphOS companion: the runtime (the apps, the Dashboard) running on the
 * phone, the glasses over Bluetooth, and the glasses' settings.
 */
import { App as Cap } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { config } from "../../runtime/src/config.ts";
import { platform } from "../../runtime/src/platform.ts";
import { Dashboard } from "../../runtime/src/dashboard.ts";
import { Glasses } from "../../runtime/src/glasses.ts";
import { L2 } from "../../runtime/src/link.ts";
import { navigation, previewRoute, suggest, type Mode, type Place } from "../../runtime/src/nav.ts";
import { NavMap } from "./navmap.ts";
import { timer } from "../../runtime/src/timer.ts";
import type { CustomWidget, DashPlace } from "../../runtime/src/config.ts";
import { Pair, type Arm } from "./ble.ts";
import { geocode, keepRunning, loadSettings, mobileApps, probeNative, readText, saveSettings, useMobilePlatform, writeText } from "./mobile.ts";
import { GlyphNative } from "./native.ts";
import { Lens } from "./lens.ts";
import { Preferences } from "@capacitor/preferences";

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const logLines: string[] = [];
function log(s: string): void {
  const line = `${new Date().toLocaleTimeString()}  ${s}`;
  console.log(line);
  logLines.unshift(line);
  logLines.length = Math.min(logLines.length, 200);
  const el = $("#log");
  if (el) el.textContent = logLines.join("\n");
}

const native = await probeNative();
useMobilePlatform();
await loadSettings();

// The AI on the phone itself, free and offline (Apple Intelligence or Gemini Nano, the phone's
// own speech recognizer): the default wherever no other service was set up (no key).
{
  const ai = config().ai;
  const unset = (p: { provider: string; key?: string; url?: string }) =>
    ((p.provider === "openai" || p.provider === "anthropic" || p.provider === "deepseek") && !p.key) ||
    (p.provider === "local" && !p.url);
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
  for (const m of dashboard.messages()) dashLens.host(m); // what was sent before it was ready
  dashLens.stand(0);
}).catch(() => {});
const dashboard = new Dashboard(null, msg => { glasses.send(msg); dashLens.host(msg); }, s => log(`dashboard: ${s}`));
glasses.host = dashboard;
pair.onLog = log;
// The glasses' messages one after the other: an app opening (TAB) is done before the hold that
// follows it (the right bar's shortcut: the Assistant, then "hold") reaches it.
let inbox: Promise<void> = Promise.resolve();
pair.onMessage = m => {
  if (m[0] === L2.VIEW) return lens.view(m.subarray(1)); // what the lenses show: the app's lens
  if (m[0] === L2.FRAME) return; // pixels: not asked for any more
  inbox = inbox.then(() => glasses.received(m)).catch(e => log(`message: ${(e as Error).message}`)).then(render);
};

// ── what the lenses show: the app's own lens (glyphOS in WebAssembly, following the glasses) ──

const lens = new Lens($("#mirror") as HTMLCanvasElement);
lens.onLive = () => $("#mirror").parentElement!.classList.add("live");
lens.load().then(() => lens.keepTicking()).catch(e => log(`lens: ${(e as Error).message}`));
pair.onSent = m => lens.host(m);
(window as any).glyphLens = lens; // for looking into it (Safari's inspector)

function mirror(on: boolean): void {
  if (!pair.arms.R?.connected) return;
  pair.arms.R.send(Uint8Array.of(L2.MIRROR, on ? 1 : 0)).catch(() => {});
}
pair.onChange = () => {
  // An arm (re)connected: both get the hello, the tabs, the time and the Dashboard again.
  if (pair.ready) {
    glasses.hello();
    mirror(document.visibilityState === "visible");
  }
  if (!pair.ready && glasses.connected) glasses.lost();
  render();
  if (pair.ready) refreshInfo();
};

await glasses.load();
dashboard.start();
setInterval(() => glasses.tick(), 60_000);

// ── the glasses' state ────────────────────────────────────────────────────────

interface Info { version: string; battery: number; panel: number; on: boolean; tab: number; up: number; safe: boolean }
const info: Partial<Record<"L" | "R", Info>> = {};

function parseDiag(m: Uint8Array): Info {
  const v = new DataView(m.buffer, m.byteOffset, m.byteLength);
  const version = new TextDecoder().decode(m.subarray(35));
  return {
    version: version.replace(" SAFE MODE", ""),
    safe: version.includes("SAFE MODE"),
    panel: v.getUint16(3, true),
    on: !!m[9],
    tab: m[10],
    up: v.getUint32(12, true),
    battery: m[26],
  };
}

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
  Assistant: '<path d="M12 3l1.8 4.9L19 9.7l-4.6 2.4L12 17l-2.4-4.9L5 9.7l5.2-1.8z"/><path d="M19 16l.7 1.8 1.8.7-1.8.7L19 21l-.7-1.8-1.8-.7 1.8-.7z"/>',
  Navigator: '<path d="M4 11l16-7-7 16-2-7z"/>',
  Translate: '<path d="M4 6h9M8.5 4v2M6 6c.8 3 3 5.5 6 7M11 6c-.8 3-3 5.5-6 7"/><path d="M13 20l4-9 4 9M14.5 17h5"/>',
  Transcribe: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0013 0M12 17.5V21"/>',
  Notes: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 12h7M9 16h5"/>',
  Timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M10 2h4"/>',
  Weather: '<circle cx="9" cy="9" r="3.5"/><path d="M9 2v1.5M2 9h1.5M4 4l1 1M14 4l-1 1"/><path d="M8 20h9a3.5 3.5 0 000-7 5 5 0 00-9.6 1.4A2.8 2.8 0 008 20z"/>',
  Hello: '<path d="M7 12V6.5a1.5 1.5 0 013 0V11M10 10V5a1.5 1.5 0 013 0v6M13 10.5V6.5a1.5 1.5 0 013 0V13M16 11.5a1.5 1.5 0 013 0V14a7 7 0 01-7 7c-2.5 0-4-1-5.5-3L4 14.5a1.5 1.5 0 012.3-1.9L7 13.5"/>',
  Music: '<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
  Mac: '<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20"/>',
};
const ABOUT: Record<string, string> = {
  Assistant: "From anywhere: hold the right touch bar 2 seconds, and speak (let go at once: it listens until you tap). The answer comes on the lenses. It searches the web, adds notes, events and reminders, and takes you places. Who answers is in Settings.",
  Translate: "Listens to whoever speaks to you and translates on the lenses, finding the language by itself. Hold the bar to translate what you say.",
  Transcribe: "The words around you, written on the lenses. Tap to start and stop.",
  Timer: "A timer on the lenses: tap to start and stop.",
  Weather: "The weather where the Dashboard says.",
  Hello: "A test app.",
};
const icon = (name: string) =>
  `<svg viewBox="0 0 24 24">${ICONS[name] ?? `<text x="12" y="17" text-anchor="middle" font-size="15" fill="currentColor" stroke="none">${name[0]}</text>`}</svg>`;

let searching = false;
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
  const r = info.R ?? info.L;
  $("#versions").textContent = `OS ${r?.version ?? __OS_VERSION__} · App ${__APP_VERSION__}`;
  $("#status-line").textContent = pair.ready
    ? `Connected${r?.safe ? " · safe mode" : ""}${pair.arms.L?.connected ? "" : " · right only"}`
    : searching ? "Looking for the glasses…" : "Glasses not connected";
  $("#connect").textContent = pair.ready ? "Disconnect" : searching ? "Looking…" : "Connect";
  $<HTMLButtonElement>("#connect").className = `${pair.ready ? "ghost" : "primary"} wide`;

  // The apps: the Dashboard (the glasses' Home) first.
  const apps = [{ name: "Dashboard", tab: 0 }, ...glasses.appNames.map((name, k) => ({ name, tab: k + 1 }))];
  $("#apps").innerHTML = apps.map(a =>
    `<button class="tile ${pair.ready && glasses.currentTab === a.tab ? "open" : ""}" data-tab="${a.tab}" data-name="${a.name}">${icon(a.name)}<span>${a.name}</span></button>`).join("");
  for (const b of document.querySelectorAll<HTMLButtonElement>("#apps .tile")) {
    b.onclick = () => openSheet(b.dataset.name!, Number(b.dataset.tab));
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>(".needs-glasses")) b.disabled = !pair.ready;
  $<HTMLButtonElement>("#sheet-open").disabled = !pair.ready;

  // Settings: what the glasses are.
  const row = (k: string, v: string) => `<dt>${k}</dt><dd>${v}</dd>`;
  $("#about").innerHTML = `<dl class="kv">${[
    row("App", __APP_VERSION__),
    row("glyphOS (this app's)", __OS_VERSION__),
    ...(["L", "R"] as const).flatMap(side => {
      const i = info[side];
      const name = side === "L" ? "Left temple" : "Right temple";
      return i ? [row(name, `glyphOS ${i.version} · ${i.battery === 255 ? "–" : i.battery + "%"} · panel ${i.panel === 0x4010 ? "ok" : "0x" + i.panel.toString(16)}`)]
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
  if (!panel && !ABOUT[name] && pair.ready) {
    // Nothing to set: straight to the glasses.
    sheetApp = null;
    return openOnGlasses(name, tab);
  }
  $("#sheet").hidden = false;
  if (name === "Navigator") {
    navigation.locate();
    (window as any).glyphNavMap?.show();
  }
}

function openOnGlasses(name: string, tab: number): void {
  if (!pair.ready) return toast("Connect the glasses first");
  pair.send(Uint8Array.of(L2.SELECT, tab));
  toast(`${name} on the lenses`);
  setTimeout(render, 300);
}

function closeAll(): void {
  $("#sheet").hidden = true;
  $("#settings").hidden = true;
}

function splash(): void {
  $("#splash-ver").textContent = `v${__OS_VERSION__} · app ${__APP_VERSION__}`;
  const el = $("#splash");
  setTimeout(() => el.classList.add("fold"), 2000);
  setTimeout(() => el.classList.add("gone"), 2300);
  setTimeout(() => el.remove(), 2800);
}

async function setup(): Promise<void> {
  splash();
  $("#open-settings").onclick = () => { $("#settings").hidden = false; render(); };
  for (const b of document.querySelectorAll<HTMLElement>("[data-close]")) b.onclick = closeAll;
  $("#sheet").onclick = e => { if (e.target === $("#sheet")) closeAll(); };
  $("#sheet-open").onclick = () => { if (sheetApp) openOnGlasses(sheetApp.name, sheetApp.tab); closeAll(); };
  $("#connect").onclick = () => connect();
  $("#wake").onclick = () => pair.arms.R?.send(Uint8Array.of(0x11, 1));
  $("#sleep").onclick = () => pair.arms.R?.send(Uint8Array.of(0x11, 0));
  $("#refresh").onclick = () => refreshInfo();

  // An arm's own log (over SMP, as scripts/glasses.sh log): the last few KB, to see what it did.
  for (const side of ["R", "L"] as const) {
    $(`#log-${side}`).onclick = async () => {
      const arm = pair.arms[side];
      const out = $("#arm-log");
      out.hidden = false;
      out.textContent = "Reading…";
      if (!arm?.connected) return void (out.textContent = "That arm is not connected.");
      try {
        const first = await arm.smp(0, 64, 1, { from: 0 });
        let at = Math.max(0, Number(first.total) - 6000), text = "";
        for (let i = 0; i < 20; i++) {
          const r = await arm.smp(0, 64, 1, { from: at });
          const t = new TextDecoder().decode(new Uint8Array(r.t));
          text += t;
          at = Number(r.at) + r.t.length;
          if (!r.t.length || at >= Number(r.total)) break;
        }
        out.textContent = text || "(empty)";
        $("#arm-log-copy").hidden = false;
        out.scrollTop = out.scrollHeight;
      } catch (e) {
        out.textContent = (e as Error).message;
      }
    };
  }
  $("#arm-log-copy").onclick = async () => {
    await navigator.clipboard.writeText($("#arm-log").textContent ?? "").catch(() => {});
    toast("Copied");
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
        cal.textContent = `Saved: the Dashboard opens ${span}° up from looking ahead.`;
        calButton.textContent = "Again";
      }
    } catch (e) {
      cal.textContent = (e as Error).message;
    }
  };
  $("#cal-reset").onclick = () => pair.arms.R?.ask(Uint8Array.of(0x31, 2), 0x92).then(() => (cal.textContent = "The default angle."));

  // Notes: what the Notes app shows.
  const notes = $<HTMLTextAreaElement>("#notes");
  notes.value = (await readText("notes")) ?? "# Notes\nWrite here: \"# A title\" starts a slide.";
  let typing: ReturnType<typeof setTimeout> | null = null;
  notes.oninput = () => {
    if (typing) clearTimeout(typing);
    typing = setTimeout(() => writeText("notes", notes.value), 500);
  };

  // ── The Dashboard: a shape, widgets in its boxes and along the strip; each widget's settings
  // in a panel (tap it). Saved as it changes; the lens above shows it.
  const BUILT: [string, string][] = [["clock", "Clock"], ["calendar", "Next event"], ["notifications", "Notifications"],
    ["weather", "Weather"], ["stocks", "Stocks"], ["chart", "Chart"], ["news", "News"]];
  const NEWS: [string, string, string][] = [
    ["ANSA", "https://www.ansa.it/sito/ansait_rss.xml", "ANSA (Italia)"],
    ["Il Post", "https://www.ilpost.it/feed/", "Il Post"],
    ["Corriere", "https://xml2.corriereobjects.it/rss/homepage.xml", "Corriere della Sera"],
    ["Repubblica", "https://www.repubblica.it/rss/homepage/rss2.0.xml", "la Repubblica"],
    ["Sole 24 Ore", "https://www.ilsole24ore.com/rss/italia.xml", "Il Sole 24 Ore"],
    ["BBC", "https://feeds.bbci.co.uk/news/world/rss.xml", "BBC World"],
    ["Guardian", "https://www.theguardian.com/world/rss", "The Guardian"],
    ["Verge", "https://www.theverge.com/rss/index.xml", "The Verge"],
    ["Ars", "https://feeds.arstechnica.com/arstechnica/index", "Ars Technica"],
    ["HN", "https://hnrss.org/frontpage", "Hacker News"],
  ];
  $<HTMLSelectElement>("#news-pick").innerHTML =
    NEWS.map(([, , name], k) => `<option value="${k}">${name}</option>`).join("") + `<option value="custom">Another feed…</option>`;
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
    weather: '<circle cx="9" cy="9" r="3.5"/><path d="M9 2.5v1.5M2.5 9H4M4.4 4.4l1 1M13.6 4.4l-1 1"/><path d="M8 19.5h9a3.5 3.5 0 0 0 0-7 5 5 0 0 0-9.5 1.5A2.8 2.8 0 0 0 8 19.5z"/>',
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
    if (k === "stocks") chips();
    if (k === "chart") chips();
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
      const g = val("#w-place") ? await geocode(val("#w-place")) : null;
      if (!g) return toast("City not found");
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
        toast(`Calendar: ${(e as Error).message}`);
      }
    };
    if (config().phoneCalendar) show().catch(() => {});
  }

  const chips = () => {
    const stocks = config().stocks;
    $("#stock-chips").innerHTML = stocks.map((s, k) => `<span class="chip">${esc(s)}<button data-k="${k}" aria-label="Remove">×</button></span>`).join("");
    for (const b of document.querySelectorAll<HTMLButtonElement>("#stock-chips button")) {
      b.onclick = () => saveDash({ stocks: config().stocks.filter((_, k) => k !== Number(b.dataset.k)) }).then(chips);
    }
    const chart = $<HTMLSelectElement>("#dash-chart");
    chart.innerHTML = stocks.map(s => `<option value="${esc(s)}">${esc(s)}</option>`).join("");
    chart.value = dsh().chart && stocks.includes(dsh().chart!) ? dsh().chart! : stocks[0] ?? "";
  };
  seg("#currency", config().currency ?? "EUR");
  {
    const k = NEWS.findIndex(([, url]) => url === config().news.url);
    $<HTMLSelectElement>("#news-pick").value = k >= 0 ? String(k) : "custom";
    $<HTMLInputElement>("#news-url").value = config().news.url;
    $<HTMLElement>(".news-custom").hidden = k >= 0;
    $<HTMLInputElement>("#place").value = config().weather.place;
  }
  chips();
  $<HTMLSelectElement>("#dash-chart").onchange = () => saveDash({ dashboard: { ...dsh(), chart: $<HTMLSelectElement>("#dash-chart").value } });
  for (const b of document.querySelectorAll<HTMLButtonElement>("#currency button")) {
    b.onclick = () => { seg("#currency", b.dataset.v!); saveDash({ currency: b.dataset.v! }); };
  }
  layoutEditor();
  calendarCard();
  const addStock = () => {
    const sym = $<HTMLInputElement>("#stock-add").value.trim().toUpperCase();
    if (!sym || config().stocks.includes(sym)) return;
    $<HTMLInputElement>("#stock-add").value = "";
    saveDash({ stocks: [...config().stocks, sym].slice(0, 6) }).then(chips);
  };
  $("#stock-add-go").onclick = addStock;
  $<HTMLInputElement>("#stock-add").onkeydown = e => { if (e.key === "Enter") addStock(); };
  $<HTMLSelectElement>("#news-pick").onchange = () => {
    const v = $<HTMLSelectElement>("#news-pick").value;
    $<HTMLElement>(".news-custom").hidden = v !== "custom";
    if (v !== "custom") {
      const [source, url] = NEWS[Number(v)];
      $<HTMLInputElement>("#news-url").value = url;
      saveDash({ news: { url, source } });
    }
  };
  $<HTMLInputElement>("#news-url").onchange = () => {
    const url = $<HTMLInputElement>("#news-url").value.trim();
    if (url) saveDash({ news: { url, source: new URL(url).hostname.replace(/^www\./, "").split(".")[0].toUpperCase() } });
  };
  $<HTMLInputElement>("#place").onchange = async () => {
    const place = $<HTMLInputElement>("#place").value.trim();
    const weather = place ? (await geocode(place)) ?? null : null;
    if (!weather) return toast(`${place}: not found`);
    $<HTMLInputElement>("#place").value = weather.place;
    await saveDash({ weather });
    toast(`Weather: ${weather.place}`);
  };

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
  (window as any).glyphNavMap = navMap;
  const input = $<HTMLInputElement>("#nav-to"), list = $("#nav-suggest");
  const fmt = (m: number, s: number) =>
    `${m >= 1000 ? (m / 1000).toFixed(m >= 10000 ? 0 : 1) + " km" : Math.round(m) + " m"} · ${s >= 3600 ? Math.floor(s / 3600) + " h " : ""}${Math.round((s % 3600) / 60)} min`;
  const preview = async () => {
    navMap.to(chosen?.at ?? null);
    const here = navigation.here;
    if (!chosen || !here) {
      $("#nav-route").textContent = chosen && !here ? "Waiting for the GPS…" : "";
      return;
    }
    $("#nav-route").textContent = "Finding the way…";
    try {
      const r = await previewRoute(here, chosen.at, mode);
      navMap.way(r.line);
      $("#nav-route").textContent = fmt(r.distance, r.duration);
    } catch (e) {
      $("#nav-route").textContent = (e as Error).message;
    }
  };
  let looking: ReturnType<typeof setTimeout> | null = null;
  input.oninput = () => {
    chosen = null;
    if (looking) clearTimeout(looking);
    looking = setTimeout(async () => {
      const found = await suggest(input.value, navigation.here, navigator.language.slice(0, 2)).catch(() => []);
      list.innerHTML = found.map((p, k) => `<li data-k="${k}"><b>${p.name}</b>${p.detail ? `<small>${p.detail}</small>` : ""}</li>`).join("");
      list.hidden = !found.length;
      for (const li of list.querySelectorAll<HTMLElement>("li")) {
        li.onclick = () => {
          chosen = found[Number(li.dataset.k)];
          input.value = chosen.name;
          list.hidden = true;
          input.blur();
          preview();
        };
      }
    }, 220);
  };
  for (const b of document.querySelectorAll<HTMLButtonElement>(".seg.modes button")) {
    b.onclick = () => {
      mode = b.dataset.mode as Mode;
      for (const x of document.querySelectorAll(".seg.modes button")) x.classList.toggle("sel", x === b);
      preview();
    };
  }
  const navState = () => {
    const n = navigation.state;
    if (n.position) navMap.here(n.position.latitude, n.position.longitude);
    $("#nav-state").textContent = n.active
      ? `${n.destination}: ${(n.remaining / 1000).toFixed(1)} km, ${Math.round(n.eta / 60)} min${n.error ? " · " + n.error : ""}`
      : n.error || "";
  };
  navigation.on(navState);
  $("#nav-go").onclick = async () => {
    const to = chosen ?? input.value.trim();
    if (!to) return;
    $("#nav-state").textContent = "Finding the way...";
    $("#nav-state").textContent = await navigation.go(to, mode).catch(e => (e as Error).message);
    navMap.way(navigation.path);
    glasses.open("Navigator");
    closeAll();
  };
  $("#nav-stop").onclick = () => { navigation.stop(); navState(); };

  // Who answers and who listens.
  const ai = config().ai;
  const v = (id: string) => $<HTMLInputElement>(`#${id}`);
  v("chat-provider").value = ai.chat.provider;
  v("chat-key").value = ai.chat.key ?? "";
  v("chat-url").value = ai.chat.url ?? "";
  v("chat-model").value = ai.chat.model ?? "";
  v("speech-provider").value = ai.speech.provider;
  v("speech-key").value = ai.speech.key ?? "";
  v("speech-url").value = ai.speech.url ?? "";
  v("speech-model").value = ai.speech.model ?? "";
  v("to").value = ai.translateTo;
  $<HTMLSelectElement>("#me").value = ai.me || "it";
  $<HTMLSelectElement>("#me").onchange = () => saveSettings({ ai: { ...config().ai, me: $<HTMLSelectElement>("#me").value } });
  // The chat model on the phone: a preset, or any GGUF on Hugging Face by its name.
  const deviceModel = $<HTMLSelectElement>("#device-model");
  const modelName = $<HTMLInputElement>("#model-name");
  const saved = ai.chat.provider === "device" ? ai.chat.model : "";
  if (saved && [...deviceModel.options].some(o => o.value === saved)) deviceModel.value = saved;
  else if (saved && saved.includes("/")) { deviceModel.value = "custom"; modelName.value = saved; }
  else deviceModel.value = deviceModel.options[0].value;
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
    $("#model-state").textContent = a.local
      ? `Downloaded: it answers on this phone, with no network.${a.apple ? " (Apple Intelligence answers first.)" : ""}`
      : `Not downloaded yet${a.localSize && a.localSize !== "?" ? ` (${a.localSize})` : ""}: it runs on the phone itself; download it once, on Wi-Fi.`;
    $("#model-dl").textContent = a.local ? "Delete" : "Download";
    ($("#model-dl") as HTMLButtonElement).dataset.state = a.local ? "delete" : "download";
  };
  deviceModel.onchange = modelState;
  modelName.onchange = modelState;
  GlyphNative.addListener("modelProgress", p => {
    $("#model-bar").hidden = false;
    ($("#model-bar").firstElementChild as HTMLElement).style.width = `${Math.round(p.fraction * 100)}%`;
    $("#model-state").textContent = `Downloading… ${Math.round(p.fraction * 100)}%`;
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
      if (b.dataset.state === "delete") await GlyphNative.deleteModel({ model: resolved });
      else {
        await GlyphNative.downloadModel({ model: resolved });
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

  const fields = () => {
    for (const [sel, card] of [["chat-provider", 0], ["speech-provider", 1]] as const) {
      const p = v(sel).value, box = v(sel).closest(".card") as HTMLElement;
      void card;
      (box.querySelector(".for-key") as HTMLElement).hidden = p === "local" || p === "device";
      (box.querySelector(".for-url") as HTMLElement).hidden = p !== "local";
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
  $("#ai-save").onclick = async () => {
    const chatKey = v("chat-key").value.trim();
    const chatProvider = v("chat-provider").value as any;
    await saveSettings({
      ai: {
        chat: {
          provider: chatProvider,
          key: chatKey || undefined,
          url: v("chat-url").value.trim() || undefined,
          model: chatProvider === "device" ? resolved : v("chat-model").value.trim() || undefined,
        },
        speech: {
          provider: v("speech-provider").value as any,
          // One OpenAI key for both, unless another is given.
          key: v("speech-key").value.trim() || (chatProvider === "openai" ? chatKey : "") || undefined,
          url: v("speech-url").value.trim() || undefined,
          model: v("speech-model").value.trim() || undefined,
          language: undefined, // found by itself
        },
        translateTo: v("to").value || "it",
        translateFrom: config().ai.translateFrom,
        search: "duckduckgo",
        speak: false,
        me: $<HTMLSelectElement>("#me").value,
      },
    });
    toast("Saved");
  };

  // Locked phone.
  const keep = v("keep");
  keep.checked = (await Preferences.get({ key: "keep" })).value === "1";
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

  $("#log-copy").onclick = async () => {
    await navigator.clipboard.writeText(logLines.join("\n")).catch(() => {});
    toast("Copied");
  };
  GlyphNative.addListener("notification", n => dashboard.notify(n.app, n.title ? `${n.title}: ${n.text}` : n.text)).catch(() => {});

  // Back from the background: the time, and the state, again.
  Cap.addListener("appStateChange", s => {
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
