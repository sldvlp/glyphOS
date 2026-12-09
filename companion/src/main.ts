// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * glyphOS companion: the runtime (the apps, the Dashboard) running on the
 * phone, the glasses over Bluetooth, and the glasses' settings.
 */
import { App as Cap } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { config } from "../../runtime/src/config.ts";
import { Dashboard } from "../../runtime/src/dashboard.ts";
import { Glasses } from "../../runtime/src/glasses.ts";
import { L2 } from "../../runtime/src/link.ts";
import { navigation, previewRoute, suggest, type Mode, type Place } from "../../runtime/src/nav.ts";
import { NavMap } from "./navmap.ts";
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
const dashboard = new Dashboard(null, msg => glasses.send(msg), s => log(`dashboard: ${s}`));
glasses.host = dashboard;
pair.onLog = log;
pair.onMessage = m => {
  if (m[0] === L2.VIEW) return lens.view(m.subarray(1)); // what the lenses show: the app's lens
  if (m[0] === L2.FRAME) return; // pixels: not asked for any more
  glasses.received(m);
  render();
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
  Assistant: "Hold the touch bar and ask: the answer comes on the lenses. It searches the web, adds notes, events and reminders, and takes you places. Who answers is in Settings.",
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
  $<HTMLButtonElement>("#connect").className = pair.ready ? "ghost" : "primary";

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
      const name = side === "L" ? "Left" : "Right";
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

  // Head-up: two positions (0x31: 0 ahead, 1 up and saved, 2 forget).
  const cal = $("#cal-step");
  let step = 0;
  $("#cal").onclick = async () => {
    const r = pair.arms.R;
    if (!r) return;
    try {
      const m = await r.ask(Uint8Array.of(0x31, step), 0x92);
      if (!m[1]) {
        cal.textContent = step ? "Too close: look further up and try again." : "The sensor does not answer.";
        step = 0;
        return;
      }
      if (step === 0) {
        step = 1;
        cal.textContent = "Now look up where the dashboard should open, then tap again.";
        $("#cal").textContent = "Save";
      } else {
        step = 0;
        const span = m[3] | (m[4] << 8);
        cal.textContent = `Saved: the dashboard opens ${span}° up from looking ahead.`;
        $("#cal").textContent = "Again";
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

  // The Dashboard's sources.
  const c = config();
  $<HTMLInputElement>("#stocks").value = c.stocks.join(", ");
  $<HTMLInputElement>("#news-url").value = c.news.url;
  $<HTMLInputElement>("#news-source").value = c.news.source;
  $<HTMLTextAreaElement>("#calendars").value = c.calendars.join("\n");
  $<HTMLInputElement>("#place").value = c.weather.place;
  $("#save").onclick = async () => {
    const place = $<HTMLInputElement>("#place").value.trim();
    let weather = config().weather;
    if (place && place !== weather.place) weather = (await geocode(place)) ?? weather;
    await saveSettings({
      stocks: $<HTMLInputElement>("#stocks").value.split(/[,\s]+/).filter(Boolean),
      news: { url: $<HTMLInputElement>("#news-url").value.trim(), source: $<HTMLInputElement>("#news-source").value.trim() || "News" },
      calendars: $<HTMLTextAreaElement>("#calendars").value.split(/\s+/).filter(Boolean),
      weather,
    });
    $<HTMLInputElement>("#place").value = weather.place;
    $("#saved").textContent = "";
    toast(`Saved · ${weather.place}`);
    dashboard.refresh();
  };
  $("#notify").onclick = () => {
    const t = $<HTMLInputElement>("#note").value.trim();
    if (t) dashboard.notify("Phone", t);
    $<HTMLInputElement>("#note").value = "";
  };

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
      const p = v(sel).value, box = document.querySelectorAll("#ai-page .card")[card] as HTMLElement;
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
        speak: config().ai.speak,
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

  // Spoken answers.
  const speak = v("speak");
  speak.checked = !!config().ai.speak;
  speak.onchange = () => saveSettings({ ai: { ...config().ai, speak: speak.checked } });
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
