// SPDX-License-Identifier: GPL-3.0-or-later
/** What the assistant can do besides talking: search the web, read a page, notes, calendar, reminders, navigation. */
import type { Tool } from "./ai.ts";
import { config } from "./config.ts";
import { setIntent } from "./intent.ts";
import { minutes, timer } from "./timer.ts";
import { navigation } from "./nav.ts";
import { platform } from "./platform.ts";

const UA = { "User-Agent": "Mozilla/5.0 (glyphOS assistant)" };

function textOf(html: string): string {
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
export async function forecast(days: number, date?: string): Promise<string> {
  const { latitude, longitude, place } = config().weather;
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
export function assistantTools(apps: string[] = [], open?: (name: string) => void): Tool[] {
  const p = platform();
  const tools: Tool[] = [
    {
      name: "get_weather",
      description: "The weather where the user is: now, and any day of the next 16. For a given day pass its date " +
        "(YYYY-MM-DD, work it out from today's date) and days 1; for the next week, days 7.",
      parameters: {
        type: "object",
        properties: { days: { type: "integer", minimum: 1, maximum: 16 }, date: { type: "string", description: "YYYY-MM-DD" } },
        required: ["days"],
      },
      run: async a => forecast(Number(a.days ?? 1), a.date ? String(a.date) : undefined),
    },
    ...(open && apps.length ? [{
      name: "open_app",
      description: `Open an app on the glasses after your answer, ONLY when the user asks for what that app shows ` +
        `(the weather, the way somewhere, notes, a timer) or asks to open it. Never otherwise. Apps: ${apps.join(", ")}. ` +
        `For Weather, view "days" (the next days) or "hours" (today).`,
      parameters: {
        type: "object",
        properties: { name: { type: "string", enum: apps }, view: { type: "string", enum: ["days", "hours"] } },
        required: ["name"],
      },
      run: async (a: Record<string, any>) => {
        const name = apps.find(n => n.toLowerCase() === String(a.name).toLowerCase());
        if (!name) return `No app called ${a.name}.`;
        if (a.view) setIntent(name, { view: a.view });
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
    {
      name: "add_note",
      description: "Add a line to the user's notes (the Notes app on the glasses).",
      parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
      run: async a => {
        if (!p.writeText) return "Notes cannot be written here.";
        const now = (await p.readText("notes")) ?? "";
        const stamp = new Date().toLocaleDateString();
        const section = `# ${stamp}`;
        const next = now.includes(section) ? `${now.trimEnd()}\n- ${a.text}\n` : `${now.trimEnd()}\n\n${section}\n- ${a.text}\n`;
        await p.writeText("notes", next.trimStart());
        return "Added.";
      },
    },
    {
      name: "navigate_to",
      description: "Start navigation on the glasses to a place (an address, a shop, a city).",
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
