// SPDX-License-Identifier: GPL-3.0-or-later
/** What the assistant can do besides talking: search the web, read a page, notes, calendar, reminders, navigation. */
import type { Tool } from "./ai.ts";
import { config } from "./config.ts";
import { findNotes, loadNotes, noteNamed, saveNotes } from "./notes.ts";
import { setIntent } from "./intent.ts";
import { minutes, timer } from "./timer.ts";
import { findSymbol } from "./company.ts";
import { navigation } from "./nav.ts";
import { platform } from "./platform.ts";
import { findCity } from "./places.ts";

const UA = { "User-Agent": "Mozilla/5.0 (glyphOS assistant)" };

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
      description: `Open an app on the glasses after your answer, ONLY when the user asks in so many words to ` +
        `open it or to be taken to it. NEVER after doing something for them: reading a note, writing one, adding a ` +
        `stock, setting the weather's town — answer and leave them where they are. Apps, with the name the ` +
        `user calls them: ${apps.map(a => label(a) !== a ? `${a} ("${label(a)}")` : a).join(", ")}. ` +
        `For Weather, view "days" (the next days) or "hours" (today). ` +
        `"on": the one thing in the app the user asked for, in their own words — a company or its ticker ` +
        `for Stocks ("NVDA", "Nvidia"), a note's title for Notes, a source for News. Opening an app on ` +
        `something never changes the Dashboard: that is dashboard_widget, and only when the user asks for it.`,
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", enum: apps },
          view: { type: "string", enum: ["days", "hours"] },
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
            if (!config().stocks.includes(sym)) {
              return `${sym} is not among the stocks the user follows. Ask whether to add it (stock_watchlist), or open Stocks without "on".`;
            }
            intent.symbol = sym;
            if (!a.view) intent.view = "info";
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
      description: "One note's text, by its title (or what it is about). This is how you read a note to the user: say its text in your answer and do not open any app.",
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
      description: "Put a note on the glasses in the Notes app, ONLY when the user asks to open or show it there. To read one out to them, use read_note and say its text: that leaves them where they are.",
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
      description: "Places near the user matching a name, before navigating: use it for a shop, a bar, a restaurant or anything the user may have said imprecisely, and read the list back so they can pick one. Returns them nearest first.",
      parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
      run: async a => {
        const found = await navigation.near(String(a.name));
        if (!found.length) return `Nothing called "${a.name}" near the user. Ask them for the street or the town, or whether the name was heard right.`;
        return JSON.stringify(found.map((p, i) => ({ n: i + 1, name: p.name, where: p.detail, km: p.km })));
      },
    },
    {
      name: "navigate_to",
      description: "Start navigation on the glasses to a place (an address, a shop, a city). `mode`: ask the user if they have not said. For a place that may be one of several near them, call find_place first and have them pick.",
      parameters: {
        type: "object",
        properties: { place: { type: "string" }, mode: { type: "string", enum: ["car", "bike", "foot"] } },
        required: ["place"],
      },
      run: async a => {
        const r = await navigation.go(String(a.place), (a.mode as "car" | "bike" | "foot") ?? "car");
        return r;
      },
    },
    ...(p.openDirections ? [{
      name: "directions_on_phone",
      description: "Open the way to a place in the phone's Maps app, which the user then follows on the phone. Use it when they ask for Maps, or for public transport (trains, buses, the metro): the glasses' own navigation cannot do those, Maps can.",
      parameters: {
        type: "object",
        properties: { place: { type: "string" }, mode: { type: "string", enum: ["car", "bike", "foot", "transit"] } },
        required: ["place"],
      },
      run: async (a: Record<string, any>) => {
        const found = await navigation.near(String(a.place));
        if (!found.length) return `Nothing called "${a.place}" near the user. Ask them where it is.`;
        const best = found[0];
        const ok = await p.openDirections!({ lat: best.at[1], lon: best.at[0], name: best.name, mode: String(a.mode ?? "car") });
        return ok ? `Maps is open on the phone, the way to ${best.name}.` : "Maps did not open on the phone.";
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
  return tools;
}
