// SPDX-License-Identifier: GPL-3.0-or-later
/** What the assistant can do besides talking: search the web, read a page, notes, calendar, reminders, navigation. */
import { fridgeMode, fridgeTemperature, hasHome, homeStatus } from "./home.ts";
import { hasTv, tv, watch, type TvAction } from "./tv.ts";
import { hasRouter, internetStatus, restartRouter } from "./net.ts";
import type { Tool } from "./ai.ts";
import { config, updateConfig } from "./config.ts";
import { findNotes, loadNotes, noteNamed, saveNotes } from "./notes.ts";
import { setIntent } from "./intent.ts";
import { minutes, span, stopwatch, timer } from "./timer.ts";
import { findSymbol } from "./company.ts";
import { navigation, sameName } from "./nav.ts";
import { askFirst } from "./skills.ts";
import { platform } from "./platform.ts";
import { findCity } from "./places.ts";

const UA = { "User-Agent": "Mozilla/5.0 (glyphOS assistant)" };

/** The user's language, for the sentences the tools hand back (they are the answer). */
const me = (): string => config().ai.me || "it";
const MODE_WORD: Record<string, Record<string, string>> = {
  car: { it: "in auto", en: "by car", es: "en coche", fr: "en voiture", de: "mit dem Auto", pt: "de carro" },
  bike: { it: "in bici", en: "by bike", es: "en bici", fr: "à vélo", de: "mit dem Fahrrad", pt: "de bicicleta" },
  foot: { it: "a piedi", en: "on foot", es: "a pie", fr: "à pied", de: "zu Fuß", pt: "a pé" },
  transit: { it: "con i mezzi", en: "by public transport", es: "en transporte público", fr: "en transports", de: "mit den Öffentlichen", pt: "em transportes públicos" },
};
const MAPS_ASK: Record<string, string> = {
  it: "Apro le mappe sul telefono per {p}, {m}?",
  en: "Shall I open Maps on the phone, the way to {p}, {m}?",
  es: "¿Abro los mapas en el teléfono para ir a {p}, {m}?",
  fr: "J'ouvre les cartes sur le téléphone pour aller à {p}, {m} ?",
  de: "Soll ich auf dem Telefon die Karten nach {p} öffnen, {m}?",
  pt: "Abro os mapas no telefone para {p}, {m}?",
};
const MAPS_OPEN: Record<string, string> = {
  it: "Ho aperto le mappe per {p}, {m}, signore.",
  en: "Maps is open, the way to {p}, {m}, sir.",
  es: "He abierto los mapas para ir a {p}, {m}, señor.",
  fr: "J'ai ouvert les cartes pour {p}, {m}, monsieur.",
  de: "Die Karten nach {p} sind offen, {m}, Sir.",
  pt: "Abri os mapas para {p}, {m}, senhor.",
};
const say = (t: Record<string, string>, v: Record<string, string>): string =>
  Object.entries(v).reduce((x, [k, a]) => x.replace(`{${k}}`, a), t[me()] ?? t.en);

export function textOf(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

/** DuckDuckGo's HTML results: no key. */
export async function webSearch(query: string): Promise<{ title: string; url: string; snippet: string }[]> {
  const r = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, { headers: UA });
  if (!r.ok) throw new Error(`search: ${r.status}`);
  const html = await r.text();
  const out: { title: string; url: string; snippet: string }[] = [];
  const re = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
  for (let m; (m = re.exec(html)) && out.length < 6;) {
    let url = m[1];
    const u = /uddg=([^&]+)/.exec(url);
    if (u) url = decodeURIComponent(u[1]);
    out.push({ title: textOf(m[2]), url, snippet: textOf(m[3]) });
  }
  return out;
}

function when(s: unknown): Date {
  const d = new Date(String(s));
  if (isNaN(d.getTime())) throw new Error(`not a date: ${s}`);
  return d;
}

/** The forecast where the Dashboard says (Open-Meteo: free, no key), for the assistant. */
/** The last weather the assistant looked up: what its answer shows as a card. */
export interface WeatherCard {
  place: string;
  now?: { temp: number; code: number };
  days: { date: string; day: string; max: number; min: number; code: number; rain: number }[];
}
export const cards: { weather: WeatherCard | null } = { weather: null };

const DAY_NAMES = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

/** The forecast: `days` from today, or from `date` (YYYY-MM-DD, up to 16 days ahead) `days` days. */
export async function forecast(days: number, date?: string, where?: { place: string; latitude: number; longitude: number }): Promise<string> {
  const { latitude, longitude, place } = where ?? config().weather;
  const today = new Date();
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const want = Math.max(1, Math.min(16, Math.round(days) || 1));
  let skip = 0;
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    skip = Math.round((new Date(date + "T12:00").getTime() - new Date(iso(today) + "T12:00").getTime()) / 86400_000);
    if (skip < 0 || skip > 15) return JSON.stringify({ error: `Only the next 16 days (from ${iso(today)}).` });
  }
  const n = Math.min(16, skip + want);
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}` +
    "&current=temperature_2m,weather_code,wind_speed_10m" +
    "&daily=temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max" +
    `&timezone=auto&forecast_days=${n}`);
  if (!r.ok) throw new Error(`Open-Meteo: ${r.status}`);
  const j = await r.json();
  const list = (j.daily.time as string[]).map((d, i) => ({
    date: d, max: j.daily.temperature_2m_max[i] as number, min: j.daily.temperature_2m_min[i] as number,
    code: j.daily.weather_code[i] as number, rain: (j.daily.precipitation_probability_max[i] ?? 0) as number,
  })).slice(skip, skip + want);
  const name = (d: string, i: number) => {
    const k = i + skip, t = new Date(d + "T12:00");
    return k === 0 ? "TODAY" : k === 1 ? "TOMORROW" : `${DAY_NAMES[t.getDay()]} ${t.getDate()}`;
  };
  cards.weather = {
    place, now: skip ? undefined : { temp: j.current.temperature_2m, code: j.current.weather_code },
    days: list.map((d, i) => ({ ...d, day: name(d.date, i) })),
  };
  return JSON.stringify({
    place,
    today: iso(today),
    weather_codes: "0 clear, 1-3 clouds, 45 fog, 51-57 drizzle, 61-67 rain, 71-77 snow, 80-82 showers, 95-99 thunderstorm",
    now: skip ? undefined : { temp_c: j.current.temperature_2m, code: j.current.weather_code, wind_kmh: j.current.wind_speed_10m },
    days: list.map(d => ({ date: d.date, max_c: d.max, min_c: d.min, code: d.code, rain_pct: d.rain })),
    shown: "The glasses show this as a weather card beside your answer: do not repeat every number, say what matters.",
  });
}

/**
 * What the assistant can do. `apps`: the glasses' apps by name; `open`: puts one on show, after
 * the answer (the assistant says what it found, then the app comes).
 */
export function assistantTools(apps: string[] = [], open?: (name: string) => void, label: (name: string) => string = n => n): Tool[] {
  const p = platform();
  const tools: Tool[] = [
    {
      name: "get_weather",
      description: "The weather anywhere: now, and any day of the next 16. `place`: the town the user names " +
        "(\"Milano\", \"Rome\"), empty for where the user is. For a given day pass its date (YYYY-MM-DD, worked out " +
        "from today's date: \"il 25 dicembre\", \"next Friday\") and days 1; for the next week, days 7.",
      parameters: {
        type: "object",
        properties: {
          place: { type: "string", description: "a town, as the user said it; empty: where the user is" },
          days: { type: "integer", minimum: 1, maximum: 16 },
          date: { type: "string", description: "YYYY-MM-DD" },
        },
        required: ["days"],
      },
      run: async a => {
        const named = a.place ? String(a.place).trim() : "";
        const hit = named ? await findCity(named, config().ai.me || "it") : null;
        if (named && !hit) return JSON.stringify({ error: `No town called ${named} found.` });
        return forecast(Number(a.days ?? 1), a.date ? String(a.date) : undefined,
          hit ? { place: hit.name, latitude: hit.latitude, longitude: hit.longitude } : undefined);
      },
    },
    ...(open && apps.length ? [{
      name: "open_app",
      description: `Open an app on the glasses, ONLY when the user asks to open it. Never after doing something ` +
        `for them (reading a note, adding a stock): answer and leave them where they are. Apps: ` +
        `${apps.map(a => label(a) !== a ? `${a} ("${label(a)}")` : a).join(", ")}. Weather view: "days" or "hours". ` +
        `"on": the one thing to open it on — a company or its symbol for Stocks (its chart comes up), a note's title, a news source. ` +
        `"open Stocks on Microsoft", "show me MSFT's chart": name "Stocks", on "Microsoft".`,
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", enum: apps },
          view: { type: "string", enum: ["days", "hours", "chart", "info"] },
          on: { type: "string" },
        },
        required: ["name"],
      },
      run: async (a: Record<string, any>) => {
        // By its name, or the one the user calls it ("Borsa").
        const asked = String(a.name).toLowerCase();
        const name = apps.find(n => n.toLowerCase() === asked || label(n).toLowerCase() === asked);
        if (!name) return `No app called ${a.name}.`;
        const on = a.on ? String(a.on).trim() : "";
        const intent: Record<string, unknown> = a.view ? { view: a.view } : {};
        if (on) {
          // "apri la borsa su NVDA": it opens on that one thing, whatever the user called it.
          if (name === "Stocks") {
            const f = await findSymbol(on).catch(() => null);
            const sym = f?.symbol ?? on.toUpperCase().replace(/[^A-Z0-9.^-]/g, "");
            // Asked to see it: it is shown. One not followed yet is followed from now (it was
            // refused, "ask whether to add it", and the user got an app opened on nothing).
            if (!config().stocks.includes(sym)) {
              if (!f) return `No listed company called "${on}" found. Say so, and ask for its name or its symbol.`;
              await updateConfig({ stocks: [...config().stocks, sym] });
            }
            intent.symbol = sym;
            // Its chart, unless its company page was asked for.
            intent.view = a.view === "info" ? "info" : "chart";
          } else if (name === "Notes") intent.note = on;
          else if (name === "News") intent.feed = on;
          else intent.on = on;
        }
        if (Object.keys(intent).length) setIntent(name, intent);
        open(name);
        return "OK";
      },
    } satisfies Tool] : []),
    {
      name: "start_timer",
      description: "Start a timer (it rings on the glasses when the time is up).",
      parameters: { type: "object", properties: { minutes: { type: "number" }, label: { type: "string" } }, required: ["minutes"] },
      run: async a => {
        const ms = Math.max(0.1, Number(a.minutes) || 1) * 60_000;
        timer.start(ms, a.label ? String(a.label) : "");
        // Not the Timer app: its countdown shows small at the top of every screen.
        return `Timer started: ${minutes(ms)}. It counts down at the top of the glasses.`;
      },
    },
    {
      name: "home_status",
      description: "The house's appliances (LG's: the fridge and the others in LG's app) and how each is now: temperatures, doors, modes. Call it for any question about them; never answer about them from memory.",
      parameters: { type: "object", properties: {} },
      run: async () => homeStatus(),
    },
    {
      name: "fridge_temperature",
      description: "Set the temperature of the fridge or of the freezer, in Celsius, when the user asks for it. Say what it returns: done, or why not, and any warning about the food it carries, always.",
      parameters: {
        type: "object",
        properties: { compartment: { type: "string", enum: ["fridge", "freezer"] }, celsius: { type: "number" }, device: { type: "string", description: "its name, if there is more than one" } },
        required: ["compartment", "celsius"],
      },
      run: async a => fridgeTemperature(String(a.device ?? ""), a.compartment === "freezer" ? "freezer" : "fridge", Number(a.celsius)),
    },
    {
      name: "fridge_mode",
      description: "Turn a mode of the fridge on or off when the user asks: express freeze, express fridge, eco.",
      parameters: {
        type: "object",
        properties: { mode: { type: "string", enum: ["express_freeze", "express_fridge", "eco"] }, on: { type: "boolean" }, device: { type: "string" } },
        required: ["mode", "on"],
      },
      run: async a => fridgeMode(String(a.device ?? ""), a.mode as "express_freeze" | "express_fridge" | "eco", a.on !== false && a.on !== "false"),
    },
    {
      name: "tv_watch",
      description: "Put something on the television by its name: a video, a song, a channel's video on YouTube, or a film or series on Netflix (\"put Stranger Things on Netflix\", \"a lo-fi playlist on YouTube\"). app: youtube or netflix; for another app it only opens the app. Say what it returns.",
      parameters: {
        type: "object",
        properties: { what: { type: "string", description: "the title, or what to look for" }, app: { type: "string", description: "youtube (the default), netflix, or another app's name" } },
        required: ["what"],
      },
      run: async a => watch(String(a.what ?? ""), String(a.app ?? ""), webSearch),
    },
    {
      name: "tv",
      description: "The television at home. Turn it on or off; volume (set, up, down, mute); play, pause; open an app or an input by its name (Netflix, YouTube, Disney+, Prime Video, HDMI 2, Live TV); change channel (up, down, or a number or name); press the remote's buttons to move inside an app (key: up, down, left, right, ok, back, home, several in a row); type text into the search box open on it; show a message; ask what it is doing. A series, season or episode cannot be opened by name: open the app, then use key and type to get there, and say so. Only when the user asks. Say what it returns.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["on", "off", "volume", "volume_up", "volume_down", "mute", "unmute", "play", "pause", "stop", "open", "channel_up", "channel_down", "channel", "key", "type", "status", "message"] },
          value: { type: "string", description: "volume: 0 to 100; open: the app's or input's name; channel: its number or name; key: the buttons, in order; type and message: the text" },
        },
        required: ["action"],
      },
      run: async a => tv(a.action as TvAction, a.value as string | undefined),
    },
    {
      name: "internet_status",
      description: "How the internet connection is: whether it answers and how fast, and at home the state of the line as the router (Iliadbox) sees it. Call it when the user asks whether the connection has problems; never answer from memory.",
      parameters: { type: "object", properties: {} },
      run: async () => internetStatus(),
    },
    {
      name: "router_restart",
      description: "Restart the home router (Iliadbox). Only when the user plainly asks to restart it: the internet at home goes away for a few minutes. Say what it returns.",
      parameters: { type: "object", properties: {} },
      run: async () => restartRouter(),
    },
    {
      name: "run_shortcut",
      description: "Run one of the user's Shortcuts on the iPhone, by its exact name (the Shortcuts app: whatever they built there, such as the robot vacuum's scenes, lights, a message to someone). Only when the user asks for it by name or has said which shortcut does what.",
      parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
      run: async a => {
        const name = String(a.name ?? "").trim();
        const open = platform().openUrl;
        if (!name) return "Not done: which shortcut?";
        if (!open) return "Not done: this device has no Shortcuts.";
        open(`shortcuts://run-shortcut?name=${encodeURIComponent(name)}`);
        return `Asked the iPhone to run the shortcut "${name}". It runs if a shortcut with exactly that name exists and the phone is unlocked with glyphOS open; whether it did cannot be seen from here.`;
      },
    },
    {
      name: "stopwatch",
      description: "The stopwatch Juno keeps: start it, stop it, take a lap, read how long it has been, reset it. Say the time it returns.",
      parameters: { type: "object", properties: { action: { type: "string", enum: ["start", "stop", "lap", "read", "reset"] } }, required: ["action"] },
      run: async a => {
        const act = String(a.action);
        if (act === "start") { stopwatch.start(); return `Stopwatch running: ${span(stopwatch.elapsed())} so far.`; }
        if (act === "stop") { stopwatch.stop(); return `Stopwatch stopped at ${span(stopwatch.elapsed())}.`; }
        if (act === "lap") { if (!stopwatch.since) return "The stopwatch is not running."; const l = stopwatch.lap(); return `Lap ${stopwatch.laps.length}: ${span(l)}. Total ${span(stopwatch.elapsed())}.`; }
        if (act === "reset") { stopwatch.reset(); return "Stopwatch back to zero."; }
        return stopwatch.since || stopwatch.before ? `${stopwatch.since ? "Running" : "Stopped"}: ${span(stopwatch.elapsed())}.` : "The stopwatch has not been started.";
      },
    },
    {
      name: "list_item",
      description: "A list kept as a note (the shopping, what to pack): add an item, tick it as done, untick it, remove it, or read what is left. \"list\": the note's title, as the user calls it; a list that does not exist yet is made when adding.",
      parameters: {
        type: "object",
        properties: { list: { type: "string" }, action: { type: "string", enum: ["add", "done", "undone", "remove", "read"] }, item: { type: "string" } },
        required: ["list", "action"],
      },
      run: async a => {
        const notes = await loadNotes();
        const title = String(a.list ?? "").trim(), act = String(a.action), what = String(a.item ?? "").trim();
        let n = noteNamed(notes, title);
        const ITEM = /^(\s*(?:[-*–—•]\s+)?)(\[( |x|X)\]\s+)?(.*)$/; // any dash, or none (notes app: the same)
        if (!n) {
          if (act !== "add" || !what) return `No list called "${title}". The notes: ${notes.map(x => x.title).slice(0, 8).join(", ") || "none"}.`;
          n = { title: title[0].toUpperCase() + title.slice(1), tags: ["list"], body: "" };
          notes.push(n);
        }
        const rows = n.body.split("\n");
        const at = what ? rows.findIndex(r => { const m = ITEM.exec(r); return !!m && m[4].trim().toLowerCase().includes(what.toLowerCase()); }) : -1;
        if (act === "add") {
          if (!what) return "Which item?";
          // Several at once ("milk, bread and eggs"): each its own line.
          for (const w of what.split(/\s*(?:,|;|\band\b|\be\b|\by\b|\bet\b|\bund\b)\s*/i).filter(Boolean)) rows.push(`- ${w}`);
          n.body = rows.filter((r, i) => r.trim() || i > 0).join("\n").replace(/^\n+/, "");
        } else if (act === "read") {
          const its = rows.map(r => ITEM.exec(r)).filter((m): m is RegExpExecArray => !!m && !!m[4].trim());
          const left = its.filter(m => !/x/i.test(m[3] ?? "")).map(m => m[4].trim());
          return left.length ? `Left on "${n.title}": ${left.join(", ")}.` : `Nothing left on "${n.title}".`;
        } else {
          if (at < 0) return `"${what}" is not on "${n.title}".`;
          const m = ITEM.exec(rows[at])!;
          if (act === "remove") rows.splice(at, 1);
          else rows[at] = `${m[1] || "- "}[${act === "done" ? "x" : " "}] ${m[4]}`;
          n.body = rows.join("\n");
        }
        await saveNotes(notes);
        return `Done: "${n.title}" updated.`;
      },
    },
    {
      name: "web_search",
      description: "Search the web. Use it for anything current or that you do not know.",
      parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
      run: async a => JSON.stringify(await webSearch(String(a.query))),
    },
    {
      name: "read_page",
      description: "The text of a web page (the first part), e.g. a search result.",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      run: async a => {
        const r = await fetch(String(a.url), { headers: UA });
        if (!r.ok) throw new Error(`${r.status}`);
        return textOf(await r.text()).slice(0, 5000);
      },
    },
    // The notes: a list with titles and tags (the Notes app shows them).
    {
      name: "list_notes",
      description: "The user's notes: their titles and tags.",
      parameters: { type: "object", properties: {} },
      run: async () => {
        const all = await loadNotes();
        return all.length ? JSON.stringify(all.map(n => ({ title: n.title, tags: n.tags }))) : "No notes.";
      },
    },
    {
      name: "search_notes",
      description: "Find notes about something (words in their title, tags or text): the best matches, with their text.",
      parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
      run: async a => {
        const found = findNotes(await loadNotes(), String(a.query)).slice(0, 3);
        return found.length ? JSON.stringify(found.map(n => ({ title: n.title, tags: n.tags, text: n.body.slice(0, 800) }))) : "Nothing found.";
      },
    },
    {
      name: "read_note",
      description: "One note's text, by its title or subject. To read a note to the user: say its text, open no app.",
      parameters: { type: "object", properties: { title: { type: "string" } }, required: ["title"] },
      run: async a => {
        const n = noteNamed(await loadNotes(), String(a.title));
        return n ? JSON.stringify({ title: n.title, tags: n.tags, text: n.body.slice(0, 2000) }) : "No such note.";
      },
    },
    {
      name: "create_note",
      description: "Make a new note, with a title, its text and tags (or add to the note with that title if it exists).",
      parameters: {
        type: "object",
        properties: { title: { type: "string" }, text: { type: "string" }, tags: { type: "array", items: { type: "string" } } },
        required: ["title", "text"],
      },
      run: async a => {
        const all = await loadNotes();
        const title = String(a.title).trim() || new Date().toLocaleDateString();
        const tags = Array.isArray(a.tags) ? a.tags.map(String) : [];
        const same = all.find(n => n.title.toLowerCase() === title.toLowerCase());
        if (same) {
          same.body = `${same.body.trimEnd()}\n${String(a.text)}`;
          same.tags = [...new Set([...same.tags, ...tags])];
        } else {
          all.unshift({ title, tags, body: String(a.text) });
        }
        await saveNotes(all);
        return same ? `Added to "${title}".` : `Note "${title}" made.`;
      },
    },
    {
      name: "delete_note",
      description: "Delete a note, by its title. Only when the user asks to delete it.",
      parameters: { type: "object", properties: { title: { type: "string" } }, required: ["title"] },
      run: async a => {
        const all = await loadNotes();
        const n = noteNamed(all, String(a.title));
        if (!n) return "No such note.";
        await saveNotes(all.filter(x => x !== n));
        return `Deleted "${n.title}".`;
      },
    },
    ...(open && apps.includes("Notes") ? [{
      name: "open_note",
      description: "Put a note on the glasses (the Notes app), ONLY when asked to open or show it there. To read one out, use read_note.",
      parameters: { type: "object", properties: { title: { type: "string" } }, required: ["title"] },
      run: async (a: Record<string, any>) => {
        const n = noteNamed(await loadNotes(), String(a.title));
        if (!n) return "No such note.";
        setIntent("Notes", { note: n.title });
        open("Notes");
        return `Opening "${n.title}".`;
      },
    } satisfies Tool] : []),
    {
      name: "find_place",
      description: "Places near the user by name (a shop, a bar, a restaurant, a street, a name maybe misheard), nearest first: read them back so the user picks one, then navigate. Pass everything the user said about it, as said: the name with its street and town (\"Hazama via Savona Milano\", \"via Savona\"), never a word of it alone.",
      parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
      run: async a => {
        const found = await navigation.near(String(a.name));
        if (!found.length) return `Nothing called "${a.name}" near the user. Ask them for the street or the town, or whether the name was heard right.`;
        return JSON.stringify(found.map((p, i) => ({ n: i + 1, name: p.name, where: p.detail, km: p.km })));
      },
    },
    {
      name: "navigate_to",
      description: "Navigate on the glasses to a place: a venue, a street, an address, a town. Call it as soon as the user asks for directions; by car unless they say otherwise. \"place\": everything the user said about it, as said, with its street and town (\"Hazama via Savona Milano\", \"via Savona\").",
      parameters: {
        type: "object",
        properties: { place: { type: "string" }, mode: { type: "string", enum: ["car", "bike", "foot"] } },
        required: ["place"],
      },
      run: async a => {
        const asked = String(a.place ?? "").trim();
        const mode = (a.mode as "car" | "bike" | "foot") ?? "car";
        if (!asked) return "No place named.";
        // The place is found here, by name, before anything starts: "Azama" became "Milano" and the
        // user was told the route was ready while nothing of the sort had happened.
        const found = await navigation.near(asked);
        const same = found.filter(f => sameName(f.name, asked));
        if (!same.length) {
          if (!found.length) return `Nothing called "${asked}" near the user. Ask them where it is (the town, the street), or whether you heard the name right.`;
          return `Near the user there is no "${asked}". The nearest places found: ${found.slice(0, 3).map(f => `${f.name} (${f.km} km)`).join(", ")}. Read these back and ask which one they meant, or where it is. Do not navigate to any of them yet.`;
        }
        if (same.length > 1 && same[1].km < same[0].km + 1.5) {
          return `More than one "${asked}" near the user: ${same.slice(0, 3).map(f => `${f.name}, ${f.detail || "?"} (${f.km} km)`).join("; ")}. Read them back and ask which one, then navigate.`;
        }
        const r = await navigation.go(same[0], mode);
        // The Navigator up on the lenses with it: without this the route ran with nothing to see,
        // and the user was told it was going while the panel just sat there.
        if (navigation.state.active) open?.("Navigator");
        return r;
      },
    },
    ...(p.openDirections ? [{
      name: "directions_on_phone",
      description: "The way to a place in the phone's Maps. Use it for Maps, and for public transport (trains, buses, metro), which the glasses cannot route.",
      parameters: {
        type: "object",
        properties: { place: { type: "string" }, mode: { type: "string", enum: ["car", "bike", "foot", "transit"] } },
        required: ["place"],
      },
      run: async (a: Record<string, any>) => {
        const asked = String(a.place ?? "").trim();
        if (!asked) return "No place named.";
        const found = await navigation.near(asked);
        const same = found.filter(f => sameName(f.name, asked));
        if (!same.length) return `Nothing called "${asked}" near the user. Ask them where it is; do not open the phone's Maps on a guess.`;
        const best = same[0];
        const mode = String(a.mode ?? "car");
        const words = { p: best.name, m: MODE_WORD[mode]?.[me()] ?? MODE_WORD[mode]?.en ?? "" };
        // The phone's Maps is off the glasses: the user's own yes opens it, never the model's word.
        // It opened the way to a theatre, by public transport, to a question about the weather.
        askFirst("maps", async () => {
          const ok = await p.openDirections!({ lat: best.at[1], lon: best.at[0], name: best.name, mode });
          return { answer: ok ? say(MAPS_OPEN, words) : "Maps did not open on the phone." };
        });
        return `NOT DONE YET. Nothing on the phone is opened without the user's yes. Ask them, word for word, and say nothing else: "${say(MAPS_ASK, words)}"`;
      },
    } as Tool] : []),
  ];
  if (p.addEvent) {
    tools.push({
      name: "add_event",
      description: "Put an event in the user's calendar. Times in ISO 8601 with the user's offset.",
      parameters: {
        type: "object",
        properties: { title: { type: "string" }, start: { type: "string" }, end: { type: "string" }, notes: { type: "string" } },
        required: ["title", "start"],
      },
      run: async a => {
        const start = when(a.start);
        const end = a.end ? when(a.end) : new Date(start.getTime() + 3600_000);
        await p.addEvent!({ title: String(a.title), start, end, notes: a.notes ? String(a.notes) : undefined });
        return `In the calendar: ${a.title}, ${start.toLocaleString()}.`;
      },
    });
  }
  if (p.addReminder) {
    tools.push({
      name: "add_reminder",
      description: "A reminder for the user, with an optional time (ISO 8601).",
      parameters: { type: "object", properties: { title: { type: "string" }, due: { type: "string" } }, required: ["title"] },
      run: async a => {
        await p.addReminder!({ title: String(a.title), due: a.due ? when(a.due) : undefined });
        return "Reminder set.";
      },
    });
  }
  // The house is for those who have it: with nothing set up in Settings → Home, Juno has none of
  // its tools (it then says it cannot, instead of asking for a token nobody has).
  const absent = new Set<string>([
    ...(hasHome() ? [] : ["home_status", "fridge_temperature", "fridge_mode"]),
    ...(hasTv() ? [] : ["tv", "tv_watch"]),
    ...(hasRouter() ? [] : ["router_restart"]),
  ]);
  return tools.filter(t => !absent.has(t.name));
}
