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
import { createServer } from "node:http";
import { ascii } from "./ui.ts";

export const SECTION = { calendar: 0, notifications: 1, stocks: 2, news: 3 } as const;
type Section = keyof typeof SECTION;
const DASH = 0x05;
const MAX_LINES = 4;
const MAX_TEXT = 96;

export interface Config {
  /** iCalendar links (Google Calendar: Settings > your calendar > "Secret address in iCal format"). */
  calendars?: string[];
  /** Yahoo Finance symbols: "AAPL", "NVDA", "FTSEMIB.MI", "^GSPC", "BTC-EUR"... */
  stocks?: string[];
  /** An RSS feed, and the name to show for it. */
  news?: { url: string; source: string };
  /** Where the weather app looks. */
  weather?: { place: string; latitude: number; longitude: number };
}

export const DEFAULT_CONFIG: Required<Config> = {
  calendars: [],
  stocks: ["AAPL", "NVDA", "FTSEMIB.MI", "BTC-EUR"],
  news: { url: "https://www.ansa.it/sito/ansait_rss.xml", source: "ANSA" },
  weather: { place: "Milano", latitude: 45.4642, longitude: 9.19 },
};

const UA = { "User-Agent": "Mozilla/5.0 (Macintosh; glyphOS runtime)" };
const clean = (s: string) => ascii(s).replace(/\|/g, "/").replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
const pad = (n: number) => String(n).padStart(2, "0");

export class Dashboard {
  private lines: Record<Section, { total: number; lines: string[] }> = {
    calendar: { total: 0, lines: [] }, notifications: { total: 0, lines: [] },
    stocks: { total: 0, lines: [] }, news: { total: 0, lines: [] },
  };
  private events: { start: Date; allDay: boolean; title: string }[] = [];
  private notes: { app: string; text: string; at: number }[] = [];
  private readonly config: Required<Config>;
  private readonly changed: (msg: Uint8Array) => void;
  private readonly log: (s: string) => void;

  constructor(config: Config, changed: (msg: Uint8Array) => void, log = (s: string) => console.log(`[dashboard] ${s}`)) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.changed = changed;
    this.log = log;
  }

  /** Every section, as DASH messages: for glasses that just connected. */
  messages(): Uint8Array[] {
    return (Object.keys(SECTION) as Section[]).map(s => this.message(s));
  }

  start(): void {
    const every = (ms: number, fn: () => Promise<void>) => {
      const run = () => fn().catch(e => this.log((e as Error).message));
      run();
      setInterval(run, ms);
    };
    every(5 * 60_000, () => this.fetchCalendars());
    every(60_000, async () => this.updateCalendar()); // "next" moves on as time passes
    every(5 * 60_000, () => this.fetchStocks());
    every(10 * 60_000, () => this.fetchNews());
    every(60_000, async () => this.updateNotifications());
  }

  /** A notification: the newest first; kept for an hour. */
  notify(app: string, text: string): void {
    const [a, t] = [clean(app), clean(text)];
    // The same from two pairs of glasses at once (glyphsim and the emulator run the same apps): once.
    if (this.notes.some(n => n.app === a && n.text === t && Date.now() - n.at < 5000)) return;
    this.notes.unshift({ app: clean(app), text: clean(text), at: Date.now() });
    this.notes.length = Math.min(this.notes.length, 20);
    this.log(`notification: ${app}: ${text}`);
    this.updateNotifications();
  }

  /** POST /notify {"app", "text"} (or ?app=&text=), GET /notifications, POST /clear. */
  listen(port = 8343): void {
    createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://localhost");
      let body = "";
      req.on("data", c => (body += c));
      req.on("end", () => {
        const done = (code: number, out: unknown) => {
          res.writeHead(code, { "Content-Type": "application/json" });
          res.end(JSON.stringify(out));
        };
        if (req.method === "POST" && url.pathname === "/notify") {
          let j: any = {};
          try { j = body ? JSON.parse(body) : {}; } catch { /* a form, or text */ }
          const app = j.app ?? url.searchParams.get("app") ?? "Note";
          const text = j.text ?? url.searchParams.get("text") ?? body;
          if (!text) return done(400, { error: "no text" });
          this.notify(String(app), String(text));
          return done(200, { ok: true });
        }
        if (req.method === "POST" && url.pathname === "/clear") {
          this.notes = [];
          this.updateNotifications();
          return done(200, { ok: true });
        }
        if (url.pathname === "/notifications") return done(200, this.notes);
        done(404, { error: "POST /notify, GET /notifications, POST /clear" });
      });
    }).on("error", e => this.log(`port ${port}: ${e.message}`))
      .listen(port, "127.0.0.1", () => this.log(`notifications: POST http://127.0.0.1:${port}/notify`));
  }

  // ── sections ──────────────────────────────────────────────────────────────

  private set(section: Section, lines: string[], total = lines.length): void {
    // Each field cleaned on its own: the '|' between them stays.
    const now = { total: Math.min(255, total), lines: lines.slice(0, MAX_LINES).map(l => l.split("|").map(clean).join("|").slice(0, MAX_TEXT)) };
    const before = this.lines[section];
    if (before.total === now.total && before.lines.join("\n") === now.lines.join("\n")) return;
    this.lines[section] = now;
    this.changed(this.message(section));
  }

  private message(section: Section): Uint8Array {
    const { total, lines } = this.lines[section];
    const out = [DASH, SECTION[section], total, lines.length];
    for (const l of lines) {
      const b = Buffer.from(l, "latin1");
      out.push(b.length, ...b);
    }
    return Uint8Array.from(out);
  }

  private updateNotifications(): void {
    const hour = Date.now() - 3600_000;
    this.notes = this.notes.filter(n => n.at > hour);
    this.set("notifications", this.notes.map(n => `${n.app}|${n.text}`), this.notes.length);
  }

  // ── calendar ──────────────────────────────────────────────────────────────

  private async fetchCalendars(): Promise<void> {
    if (!this.config.calendars.length) return;
    const all: typeof this.events = [];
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
      const when = e.allDay ? "all day" : `${pad(e.start.getHours())}:${pad(e.start.getMinutes())}`;
      return `${tomorrow ? "tomorrow " : ""}${when}|${e.title}`;
    }), next.length);
  }

  // ── stocks ────────────────────────────────────────────────────────────────

  private async fetchStocks(): Promise<void> {
    const out: string[] = [];
    for (const sym of this.config.stocks.slice(0, MAX_LINES)) {
      try {
        const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1d&interval=1d`, { headers: UA });
        if (!r.ok) throw new Error(String(r.status));
        const meta = (await r.json()).chart?.result?.[0]?.meta;
        const price = meta?.regularMarketPrice, prev = meta?.chartPreviousClose ?? meta?.previousClose;
        if (typeof price !== "number") throw new Error("no price");
        out.push(stockLine(sym, price, prev));
      } catch (e) {
        this.log(`stocks: ${sym}: ${(e as Error).message}`);
      }
    }
    if (out.length) this.set("stocks", out);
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
