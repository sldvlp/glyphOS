// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The Dashboard's lines (shell.h, link v2's DASH): what the glasses' first page
 * shows besides the time. Gathered here, on the host, and sent to every pair of
 * glasses when they change.
 *
 *   calendar       the next events, from iCalendar (.ics) links in config.json
 *   notifications  from apps (ui.notify) and from anything that POSTs to
 *                  http://127.0.0.1:8343/notify   {"app": "Mail", "text": "..."}
 *   stocks         Yahoo Finance's public chart data, for the symbols in config.json
 *   news           the headlines of an RSS feed
 *
 * Nothing here needs an account or a key.
 */
import { ascii, utf8 } from "./ui.ts";
import { tr, uiLang } from "./lang.ts";

export const SECTION = { calendar: 0, notifications: 1, stocks: 2, news: 3, weather: 4, layout: 5, chart: 6, custom: 7, ticker: 8, info: 9 } as const;
type Section = keyof typeof SECTION;
const DASH = 0x05;
const MAX_LINES = 8;
const MAX_TEXT = 96;
const DASH_MAX = 96; // the glasses' line: DASH_TEXT in shell/shell.h, in bytes (UTF-8: 2 a Cyrillic letter)

import { platform } from "./platform.ts";
import { config, DEFAULT_CONFIG, type Config, type CustomWidget, type DashPlace } from "./config.ts";
export { DEFAULT_CONFIG, type Config } from "./config.ts";

const UA = { "User-Agent": "Mozilla/5.0 (Macintosh; glyphOS runtime)" };
const clean = (s: string) => ascii(s).replace(/\|/g, "/").replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
const pad = (n: number) => String(n).padStart(2, "0");

export interface Notice { app: string; text: string; at: number; key?: string }

/** The notifications on hand, for the Notifications app (and anything else that wants them). */
export const notices = { list: [] as Notice[], listeners: new Set<() => void>() };

export class Dashboard {
  private lines: Record<Section, { total: number; lines: string[] }> = {
    calendar: { total: 0, lines: [] }, notifications: { total: 0, lines: [] },
    stocks: { total: 0, lines: [] }, news: { total: 0, lines: [] },
    weather: { total: 0, lines: [] }, layout: { total: 0, lines: [] }, chart: { total: 0, lines: [] },
    custom: { total: 0, lines: [] }, ticker: { total: 0, lines: [] }, info: { total: 0, lines: [] },
  };
  private events: { start: Date; allDay: boolean; title: string }[] = [];
  private notes: Notice[] = [];
  private readonly changed: (msg: Uint8Array) => void;
  private readonly log: (s: string) => void;

  /** The settings, as they are now (config.ts): they can change while it runs. */
  private get config(): Required<Config> {
    return config();
  }

  constructor(_config: Config | null, changed: (msg: Uint8Array) => void, log = (s: string) => console.log(`[dashboard] ${s}`)) {
    this.changed = changed;
    this.log = log;
  }

  /** The Status page's lines: the app's version, then its last log lines (newest first). */
  info(version: string, log: string[]): void {
    this.set("info", [version, ...log.slice(0, 2)]);
  }

  /** Every section, as DASH messages: for glasses that just connected. */
  messages(): Uint8Array[] {
    return (Object.keys(SECTION) as Section[]).map(s => this.message(s));
  }

  /** The settings changed: everything fetched again now. */
  refresh(): void {
    const run = (fn: () => Promise<void>) => fn().catch(e => this.log((e as Error).message));
    run(async () => this.updateLayout());
    run(() => this.fetchCalendars());
    run(() => this.fetchStocks());
    run(() => this.fetchNews());
    run(() => this.fetchWeather());
    run(() => this.fetchChart());
    run(() => this.fetchCustom());
  }

  start(): void {
    const every = (ms: number, fn: () => Promise<void>) => {
      const run = () => fn().catch(e => this.log((e as Error).message));
      run();
      setInterval(run, ms);
    };
    every(5 * 60_000, () => this.fetchCalendars());
    every(2 * 60_000, () => this.fetchCustom());
    every(60_000, async () => this.updateCalendar()); // "next" moves on as time passes
    every(60_000, () => this.fetchStocks()); // live enough, without a nod
    every(10 * 60_000, () => this.fetchNews());
    every(15 * 60_000, () => this.fetchWeather());
    every(2 * 60_000, () => this.fetchChart());
    every(60_000, async () => this.updateLayout());
    every(60_000, async () => this.updateNotifications());
  }

  /**
   * A notification, the newest first. `key`: the phone's own id for it (the iPhone's, Android's):
   * the same one again replaces it, and `forget` drops it when it is cleared on the phone. Without
   * one (the timer's, the apps'), kept a day.
   */
  notify(app: string, text: string, key?: string): void {
    const [a, t] = [clean(app), clean(text)];
    // The same from two pairs of glasses at once (glyphsim and the emulator run the same apps): once.
    if (this.notes.some(n => (key ? n.key === key : n.app === a && n.text === t) && Date.now() - n.at < 5000)) return;
    this.notes = this.notes.filter(n => !key || n.key !== key);
    this.notes.unshift({ app: a, text: t, at: Date.now(), key });
    this.notes.length = Math.min(this.notes.length, 50);
    this.log(`notification: ${app}: ${text}`);
    this.updateNotifications();
  }

  /** Cleared on the phone: off the glasses too. */
  forget(key: string): void {
    const before = this.notes.length;
    this.notes = this.notes.filter(n => n.key !== key);
    if (this.notes.length !== before) this.updateNotifications();
  }

  /** The notifications kept (the newest first). */
  notifications(): Notice[] {
    return this.notes.slice();
  }

  clearNotifications(): void {
    this.notes = [];
    this.updateNotifications();
  }

  // ── sections ──────────────────────────────────────────────────────────────

  private set(section: Section, lines: string[], total = lines.length): void {
    // Each field cleaned on its own: the '|' between them stays.
    const now = { total: Math.min(255, total), lines: lines.slice(0, MAX_LINES).map(l => l.split("|").map(clean).join("|").slice(0, MAX_TEXT)) };
    const before = this.lines[section];
    if (before.total === now.total && before.lines.join("\n") === now.lines.join("\n")) return;
    this.lines[section] = now;
    this.changed(this.message(section));
    if (section !== "ticker" && section !== "layout" && section !== "info") this.updateTicker();
  }

  private message(section: Section): Uint8Array {
    const { total, lines } = this.lines[section];
    const out = [DASH, SECTION[section], total, lines.length];
    for (const l of lines) {
      const b = utf8(l, DASH_MAX); // UTF-8, at a whole letter: the glasses read it (DASH_TEXT in shell.h)
      out.push(b.length, ...b);
    }
    return Uint8Array.from(out);
  }

  private updateNotifications(): void {
    // The phone's (with a key) stay until cleared there; the others a day.
    const day = Date.now() - 86400_000;
    this.notes = this.notes.filter(n => n.key || n.at > day);
    notices.list = this.notes.slice();
    for (const l of notices.listeners) l();
    this.set("notifications", this.notes.map(n => `${n.app}|${n.text}`), this.notes.length);
  }

  // ── calendar ──────────────────────────────────────────────────────────────

  private async fetchCalendars(): Promise<void> {
    const all: typeof this.events = [];
    // The phone's own calendars (connected in the app: Apple, Google, TimeTree, anything the phone syncs).
    const p = platform();
    if (this.config.phoneCalendar && p.listEvents) {
      const now = new Date(), from = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const list = await p.listEvents(from, new Date(+from + 2 * 86400_000), this.config.phoneCalendars?.length ? this.config.phoneCalendars : undefined);
      for (const e of list ?? []) all.push({ title: e.title, start: e.start, allDay: e.allDay } as (typeof this.events)[number]);
    }
    if (!this.config.calendars.length && !all.length) return void ((this.events = []), this.updateCalendar());
    for (const url of this.config.calendars) {
      const r = await fetch(url.replace(/^webcal:/, "https:"), { headers: UA });
      if (!r.ok) throw new Error(`calendar: ${r.status}`);
      all.push(...parseIcs(await r.text()));
    }
    this.events = all.sort((a, b) => +a.start - +b.start);
    this.updateCalendar();
  }

  private updateCalendar(): void {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const horizon = new Date(+today + 2 * 86400_000); // today and tomorrow
    const next = this.events.filter(e => (e.allDay ? +e.start >= +today : +e.start >= +now - 5 * 60_000) && e.start < horizon);
    this.set("calendar", next.map(e => {
      const tomorrow = e.start >= new Date(+today + 86400_000);
      const when = e.allDay ? tr("all day") : `${pad(e.start.getHours())}:${pad(e.start.getMinutes())}`;
      return `${tomorrow ? tr("tomorrow") + " " : ""}${when}|${e.title}`;
    }), next.length);
  }

  // ── stocks ────────────────────────────────────────────────────────────────

  private async fetchStocks(): Promise<void> {
    const out: string[] = [];
    const shown = (this.config.stocksShown ?? []).filter(s => this.config.stocks.includes(s));
    for (const sym of (shown.length ? shown : this.config.stocks).slice(0, MAX_LINES)) {
      try {
        const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1d&interval=1d`, { headers: UA });
        if (!r.ok) throw new Error(String(r.status));
        const meta = (await r.json()).chart?.result?.[0]?.meta;
        const price = meta?.regularMarketPrice, prev = meta?.chartPreviousClose ?? meta?.previousClose;
        if (typeof price !== "number") throw new Error("no price");
        const k = await this.rate(meta?.currency);
        out.push(stockLine(sym, price * k, prev ? prev * k : undefined));
      } catch (e) {
        this.log(`stocks: ${sym}: ${(e as Error).message}`);
      }
    }
    if (out.length) this.set("stocks", out);
  }

  // ── layout, weather, chart ───────────────────────────────────────────────────

  private rates = new Map<string, { k: number; at: number }>();

  /** A price quoted in `from` into the settings' currency: the factor (Yahoo's exchange rates, an hour). */
  private async rate(from?: string): Promise<number> {
    const to = this.config.currency;
    if (!to || !from || from === to) return 1;
    // Pence: the London quotes.
    const base = from === "GBp" || from === "GBX" ? "GBP" : from;
    const scale = base !== from ? 0.01 : 1;
    const key = `${base}${to}`;
    const kept = this.rates.get(key);
    if (kept && Date.now() - kept.at < 3600_000) return kept.k * scale;
    const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${key}=X?range=1d&interval=1d`, { headers: UA });
    const k = r.ok ? (await r.json()).chart?.result?.[0]?.meta?.regularMarketPrice : null;
    if (typeof k !== "number") return scale; // as quoted, rather than nothing
    this.rates.set(key, { k, at: Date.now() });
    return k * scale;
  }

  /** Which places show what (the phone's Dashboard settings). */
  private updateLayout(): void {
    const places = this.places();
    const code: Record<string, string> = { clock: "k", calendar: "c", notifications: "n", weather: "w", stocks: "s", chart: "g", news: "e" };
    const d = this.config.dashboard ?? DEFAULT_CONFIG.dashboard;
    const strip = d.stripItems ? (d.stripItems.length ? "c" : "-") : ({ ticker: "t", stocks: "s", news: "e", none: "-" }[d.strip] ?? "t");
    this.set("layout", [`G|${strip}|${places.map(p => `${code[p.kind] ?? (/^[A-H]$/.test(p.kind) ? p.kind : "")}${p.x}${p.y}${p.w}${p.h}`).filter(e => e.length === 5).join("")}`]);
    this.updateTicker();
  }

  /** The places, from the settings (the first form, top and bottom, turned into places). */
  private places(): DashPlace[] {
    const d = this.config.dashboard ?? DEFAULT_CONFIG.dashboard;
    if (d.places?.length) return d.places;
    const out: DashPlace[] = [{ kind: "clock", x: 0, y: 0, w: 2, h: 2 }];
    if (d.top && d.top !== "none") out.push({ kind: d.top as DashPlace["kind"], x: 2, y: 0, w: 2, h: 1 });
    if (d.bottom && d.bottom !== "none") out.push({ kind: d.bottom as DashPlace["kind"], x: 2, y: 1, w: 2, h: 1 });
    return out;
  }

  private shows(kind: string): boolean {
    const strip = (this.config.dashboard ?? DEFAULT_CONFIG.dashboard).stripItems ?? [];
    return this.places().some(p => p.kind === kind) || strip.includes(kind);
  }

  // ── the strip along the bottom: the pieces the user chose, in order ───────

  private updateTicker(): void {
    const items = (this.config.dashboard ?? DEFAULT_CONFIG.dashboard).stripItems;
    if (!items) return;
    const out: string[] = [];
    const sec = (s: Section) => this.lines[s].lines;
    const f = (line: string, i: number) => line.split("|")[i] ?? "";
    for (const k of items) {
      if (k === "stocks") for (const l of sec("stocks")) out.push(`${f(l, 0)}|${f(l, 1)} ${f(l, 2)}`);
      else if (k === "chart") for (const l of sec("chart").slice(0, 1)) out.push(`${f(l, 0)}|${f(l, 1)} ${f(l, 2)}`);
      else if (k === "news") for (const l of sec("news").slice(0, 2)) out.push(`${f(l, 0)}|${f(l, 1).slice(0, 70)}`);
      else if (k === "weather") for (const l of sec("weather").slice(0, 1)) out.push(`${f(l, 0)}|${f(l, 1)} C ${tr(f(l, 2))}  ${tr(`LOW ${f(l, 3)} HIGH ${f(l, 4)}`)}`);
      else if (k === "calendar") for (const l of sec("calendar").slice(0, 2)) out.push(`${f(l, 0)}|${f(l, 1)}`); // the when, then what: no English "NEXT"
      else if (k === "notifications") for (const l of sec("notifications").slice(0, 2)) out.push(`${f(l, 0)}|${f(l, 1).slice(0, 70)}`);
      else if (k === "clock") {
        const d = new Date();
        out.push(`|${d.toLocaleDateString(uiLang() === "en" ? "en-GB" : uiLang(), { weekday: "short", day: "numeric", month: "short" })}`);
      } else if (/^[A-H]$/.test(k)) {
        const l = sec("custom")[k.charCodeAt(0) - 65];
        if (l && f(l, 1)) out.push(l);
      }
    }
    this.set("ticker", out.slice(0, MAX_LINES));
  }

  // ── the user's own widgets ────────────────────────────────────────────────

  private async fetchCustom(): Promise<void> {
    const list = this.config.widgets ?? [];
    if (!list.length) return void this.set("custom", []);
    const lines: string[] = [];
    await Promise.all(list.map(async w => {
      const i = w.id.charCodeAt(0) - 65;
      if (i < 0 || i >= MAX_LINES) return;
      let text = "";
      try {
        text = await this.customText(w);
      } catch (e) {
        text = "Not now";
        this.log(`widget ${w.label}: ${(e as Error).message}`);
      }
      lines[i] = `${w.label}|${text}`;
    }));
    for (let i = 0; i < lines.length; i++) lines[i] ??= "";
    this.set("custom", lines);
  }

  private async customText(w: CustomWidget): Promise<string> {
    switch (w.type) {
      case "text":
        return w.text ?? "";
      case "feed": {
        if (!w.url) return "";
        const r = await fetch(w.url, { headers: UA });
        if (!r.ok) throw new Error(String(r.status));
        return parseRss(await r.text())[0] ?? "";
      }
      case "stock": {
        if (!w.symbol) return "";
        const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(w.symbol)}?range=1d&interval=1d`, { headers: UA });
        if (!r.ok) throw new Error(String(r.status));
        const meta = (await r.json()).chart?.result?.[0]?.meta;
        const price = meta?.regularMarketPrice, prev = meta?.chartPreviousClose ?? meta?.previousClose;
        if (typeof price !== "number") throw new Error("no price");
        const k = await this.rate(meta?.currency);
        const [, p, ch] = stockLine(w.symbol, price * k, prev ? prev * k : undefined).split("|");
        const cur = this.config.currency || meta?.currency || "";
        return `${p} ${cur}  ${ch}`;
      }
      case "countdown": {
        if (!w.date) return "";
        const ms = new Date(w.date.length <= 10 ? `${w.date}T00:00` : w.date).getTime() - Date.now();
        if (Number.isNaN(ms)) return "";
        if (ms <= 0) return "Today";
        const days = Math.floor(ms / 86400_000), hours = Math.floor((ms % 86400_000) / 3600_000);
        return days >= 2 ? `${days} days` : days === 1 ? `1 day ${hours} h` : `${hours} h ${Math.floor((ms % 3600_000) / 60_000)} min`;
      }
      case "web": {
        if (!w.url) return "";
        const r = await fetch(w.url, { headers: UA });
        if (!r.ok) throw new Error(String(r.status));
        const body = await r.text();
        let v: unknown = body;
        try {
          v = JSON.parse(body);
          for (const k of (w.path ?? "").split(".").filter(Boolean)) v = (v as Record<string, unknown>)?.[k];
        } catch { /* text */ }
        const s = typeof v === "number" ? String(Math.round(v * 100) / 100) : typeof v === "string" ? v : JSON.stringify(v);
        return `${(s ?? "").slice(0, 80)}${w.suffix ?? ""}`;
      }
      case "weather": {
        if (w.latitude === undefined || w.longitude === undefined) return "";
        const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${w.latitude}&longitude=${w.longitude}` +
          "&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1", { headers: UA });
        if (!r.ok) throw new Error(String(r.status));
        const j = await r.json();
        return `${Math.round(j.current.temperature_2m)} C ${tr(weatherWords(j.current.weather_code))}  ${tr(`LOW ${Math.round(j.daily.temperature_2m_min[0])} HIGH ${Math.round(j.daily.temperature_2m_max[0])}`)}`;
      }
    }
    return "";
  }

  private async fetchWeather(): Promise<void> {
    if (!this.shows("weather")) return;
    const { latitude, longitude, place } = this.config.weather;
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}` +
      "&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1", { headers: UA });
    if (!r.ok) throw new Error(`weather: ${r.status}`);
    const j = await r.json();
    const words = weatherWords(j.current.weather_code);
    this.set("weather", [`${place}|${Math.round(j.current.temperature_2m)}|${words}|${Math.round(j.daily.temperature_2m_min[0])}|${Math.round(j.daily.temperature_2m_max[0])}|${j.current.weather_code}`]);
  }

  /** One stock's day as a line: its points scaled to 00..99. */
  private async fetchChart(): Promise<void> {
    if (!this.shows("chart")) return;
    const sym = this.config.dashboard?.chart || this.config.stocks[0];
    if (!sym) return;
    const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=5d&interval=30m`, { headers: UA });
    if (!r.ok) throw new Error(`chart: ${r.status}`);
    const res = (await r.json()).chart?.result?.[0];
    const closes = ((res?.indicators?.quote?.[0]?.close ?? []) as (number | null)[]).filter((v): v is number => typeof v === "number");
    const price = res?.meta?.regularMarketPrice, prev = res?.meta?.chartPreviousClose ?? res?.meta?.previousClose;
    if (closes.length < 2 || typeof price !== "number") throw new Error("chart: no data");
    const pts = closes.slice(-36);
    const lo = Math.min(...pts), hi = Math.max(...pts);
    const scaled = pts.map(v => String(Math.round(hi > lo ? ((v - lo) / (hi - lo)) * 99 : 50)).padStart(2, "0")).join("");
    const k = await this.rate(res?.meta?.currency);
    const [name, p, ch] = stockLine(sym, price * k, prev ? prev * k : undefined).split("|");
    const cur = this.config.currency || res?.meta?.currency || "";
    this.set("chart", [`${name}|${cur === "USD" ? "$" + p : cur ? `${p} ${cur}` : p}|${ch}|${scaled}`]);
  }

  // ── news ──────────────────────────────────────────────────────────────────

  private async fetchNews(): Promise<void> {
    const { url, source } = this.config.news;
    if (!url) return;
    const r = await fetch(url, { headers: UA });
    if (!r.ok) throw new Error(`news: ${r.status}`);
    const titles = parseRss(await r.text()).slice(0, 3);
    this.set("news", titles.map(t => `${source}|${t}`));
  }
}

/** WMO weather codes, in words (Open-Meteo). */
export function weatherWords(code: number): string {
  const w: [number, string][] = [[0, "Clear"], [1, "Mostly clear"], [2, "Partly cloudy"], [3, "Overcast"], [48, "Fog"],
    [57, "Drizzle"], [67, "Rain"], [77, "Snow"], [82, "Showers"], [86, "Snow showers"], [99, "Thunderstorm"]];
  return (w.find(([c]) => code <= c) ?? w[w.length - 1])[1];
}

/** "AAPL|231.40|+1.2%": the symbol without its exchange suffix. */
export function stockLine(sym: string, price: number, prev?: number): string {
  const name = sym.replace(/^\^/, "").replace(/\.[A-Z]+$/, "").replace(/-(EUR|USD)$/, "");
  const p = price >= 1000 ? price.toFixed(0) : price.toFixed(2);
  const ch = prev ? ((price / prev - 1) * 100) : 0;
  return `${name}|${p}|${ch >= 0 ? "+" : ""}${ch.toFixed(1)}%`;
}

/** Headlines from an RSS (or Atom) feed. */
export function parseRss(xml: string): string[] {
  const out: string[] = [];
  const items = xml.match(/<(item|entry)\b[\s\S]*?<\/\1>/g) ?? [];
  for (const item of items) {
    const m = /<title[^>]*>([\s\S]*?)<\/title>/.exec(item);
    if (m) out.push(decode(m[1]));
  }
  return out.filter(Boolean);
}

function decode(s: string): string {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .trim();
}

/**
 * Events from an iCalendar file: start, all-day or not, title. Repeating
 * events (RRULE) count by their first date only, except weekly and daily ones,
 * which are moved to their next date.
 */
export function parseIcs(text: string): { start: Date; allDay: boolean; title: string }[] {
  const unfolded = text.replace(/\r?\n[ \t]/g, "");
  const out: { start: Date; allDay: boolean; title: string }[] = [];
  for (const block of unfolded.split("BEGIN:VEVENT").slice(1)) {
    const body = block.split("END:VEVENT")[0];
    const prop = (name: string) => new RegExp(`^${name}(;[^:\\n]*)?:(.*)$`, "m").exec(body);
    const ds = prop("DTSTART"), sum = prop("SUMMARY");
    if (!ds) continue;
    const allDay = /VALUE=DATE(?!-)/.test(ds[1] ?? "") || /^\d{8}$/.test(ds[2].trim());
    let start = icsDate(ds[2].trim());
    if (!start) continue;
    const rule = prop("RRULE")?.[2] ?? "";
    const freq = /FREQ=(DAILY|WEEKLY)/.exec(rule)?.[1];
    const until = /UNTIL=(\w+)/.exec(rule)?.[1];
    if (freq) {
      const step = (freq === "DAILY" ? 1 : 7) * 86400_000;
      const end = until ? icsDate(until) : null;
      const today = new Date(new Date().setHours(0, 0, 0, 0));
      while (start < today) start = new Date(+start + step);
      if (end && start > end) continue;
    }
    out.push({ start, allDay, title: (sum?.[2] ?? "").replace(/\\([,;\\])/g, "$1").replace(/\\n/gi, " ") });
  }
  return out;
}

function icsDate(v: string): Date | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/.exec(v);
  if (!m) return null;
  const [, y, mo, d, h = "0", mi = "0", s = "0", z] = m;
  // With a TZID, the time is taken as this computer's own (the usual case: your calendar, your time zone).
  return z ? new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)) : new Date(+y, +mo - 1, +d, +h, +mi, +s);
}
