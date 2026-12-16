// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The News app's feeds and their headlines, shared: the app reads them, the Dashboard's News widget
 * shows the one it picked, the assistant reads them out. Fetched at most every few minutes.
 */
import { config } from "./config.ts";
import { platform } from "./platform.ts";

export interface Feed { url: string; source: string; /** the news where you are (localFeed) */ local?: boolean }
export interface Headline { title: string; link: string; summary: string; date?: Date }

/** The News app's feeds (the widget's own one too, if it is not among them). */
/** Feeds known by name: the phone's News page offers them, Juno finds them ("aggiungi il Post alle notizie"). */
export const KNOWN_FEEDS: [string, string, string][] = [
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

/** A topic as a feed: Google News' search, in the user's language ("Formula 1", "Milano"). */
export function topicFeed(topic: string, lang = "it"): Feed {
  const region = ({ it: "IT", en: "US", es: "ES", fr: "FR", de: "DE", pt: "PT" } as Record<string, string>)[lang] ?? "US";
  return {
    url: `https://news.google.com/rss/search?q=${encodeURIComponent(topic)}&hl=${lang}&gl=${region}&ceid=${region}:${lang}`,
    source: topic[0].toUpperCase() + topic.slice(1),
  };
}

/**
 * The news where you are, without choosing it: the phone's position, the town it is in (Photon),
 * and Google News for that town in the user's language. Asked again every half hour at most;
 * null with no position (no GPS, refused, on a computer).
 */
let near: { at: number; feed: Feed | null } | null = null;
export async function localFeed(lang = "it"): Promise<Feed | null> {
  if (near && Date.now() - near.at < 30 * 60_000) return near.feed;
  const watch = platform().watchPosition;
  if (!watch) return null;
  const fix = await new Promise<{ latitude: number; longitude: number } | null>(done => {
    let stop: (() => void) | null = null;
    const t = setTimeout(() => { stop?.(); done(null); }, 10_000);
    stop = watch(p => { clearTimeout(t); setTimeout(() => stop?.(), 0); done(p); });
  });
  if (!fix) return near?.feed ?? null;
  let town = "";
  try {
    const r = await fetch(`https://photon.komoot.io/reverse?lat=${fix.latitude}&lon=${fix.longitude}&limit=1&lang=${lang === "it" || lang === "de" || lang === "fr" ? lang : "en"}`);
    const p = ((await r.json()) as any).features?.[0]?.properties ?? {};
    town = p.city || p.town || p.village || p.county || "";
  } catch { /* no town: no local news this time */ }
  near = { at: Date.now(), feed: town ? { ...topicFeed(town, lang), local: true } : null };
  return near.feed;
}

export function newsFeeds(): Feed[] {
  const c = config();
  const list = [...(c.newsFeeds ?? [])];
  if (c.news?.url && !list.some(f => f.url === c.news.url)) list.unshift(c.news);
  return list;
}

const kept = new Map<string, { at: number; items: Headline[] }>();
const UA = { "User-Agent": "Mozilla/5.0 (glyphOS news)" };

export async function headlines(url: string, fresh = false): Promise<Headline[]> {
  const k = kept.get(url);
  if (k && !fresh && Date.now() - k.at < 5 * 60_000) return k.items;
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`feed: ${r.status}`);
  const items = parseFeed(await r.text());
  if (!items.length) throw new Error("feed: no headlines");
  kept.set(url, { at: Date.now(), items });
  return items;
}

/** The items of an RSS (or Atom) feed: title, link, a summary in plain text. */
export function parseFeed(xml: string): Headline[] {
  const out: Headline[] = [];
  for (const item of xml.match(/<(item|entry)\b[\s\S]*?<\/\1>/g) ?? []) {
    const tag = (n: string) => new RegExp(`<${n}\\b[^>]*>([\\s\\S]*?)<\\/${n}>`).exec(item)?.[1] ?? "";
    const title = decode(tag("title"));
    if (!title) continue;
    const link = decode(tag("link")) || /<link[^>]*href="([^"]+)"/.exec(item)?.[1] || "";
    const summary = decode(tag("description") || tag("summary") || tag("content:encoded") || tag("content")).slice(0, 1200);
    const when = tag("pubDate") || tag("published") || tag("updated") || tag("dc:date");
    const date = when ? new Date(decode(when)) : undefined;
    out.push({ title, link, summary, date: date && !isNaN(date.getTime()) ? date : undefined });
  }
  return out;
}

function decode(s: string): string {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ").trim();
}

/** The name to show for a feed's address: "www.ilpost.it" → "ILPOST". */
export function sourceOf(url: string): string {
  try { return new URL(url).hostname.replace(/^(www|feeds?|rss|xml\d?)\./, "").split(".")[0].toUpperCase(); } catch { return "RSS"; }
}

// ── the article itself, and in the user's language ─────────────────────────────

const articles = new Map<string, string[]>();

/** An article's text, as paragraphs: the page fetched, its main text kept (not menus and footers). */
export async function article(url: string): Promise<string[]> {
  const kept = articles.get(url);
  if (kept) return kept;
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`article: ${r.status}`);
  let html = await r.text();
  html = html.replace(/<(script|style|noscript|svg|nav|header|footer|aside|form|figure)\b[\s\S]*?<\/\1>/gi, " ");
  const main = /<article\b[\s\S]*?<\/article>/i.exec(html)?.[0] ?? /<main\b[\s\S]*?<\/main>/i.exec(html)?.[0] ?? html;
  const paras = [...main.matchAll(/<(p|h2|h3|li)\b[^>]*>([\s\S]*?)<\/\1>/gi)]
    .map(m => decode(m[2]))
    .filter(t => t.length > 50 && !/cookie|newsletter|abbonati|subscribe|iscriviti|javascript|copyright|©/i.test(t));
  const out: string[] = [];
  let total = 0;
  for (const p of paras) {
    if (out.includes(p)) continue;
    out.push(p);
    total += p.length;
    if (total > 5000) break;
  }
  if (!out.length) throw new Error("article: no text found");
  articles.set(url, out);
  return out;
}

const translations = new Map<string, string>();

/**
 * Not in `to`, plainly: a text whose language is not sure (a short headline) is left as it is. It
 * used to go to the model whenever its language was not sure, so Italian headlines showed
 * "Translating" to an Italian reader.
 */
function foreign(t: string, to: string, languageOf: (t: string) => string | null, notIn: (t: string, l: any) => boolean): boolean {
  const l = languageOf(t);
  return l ? l !== to : notIn(t, to);
}

/** Whether any of `texts` would be translated into `to` (the app shows "Translating" only then). */
export async function needsTranslation(texts: string[], to: string): Promise<boolean> {
  const { languageOf, notIn } = await import("./jarvis.ts");
  return texts.some(t => t.trim() && !translations.has(`${to}|${t}`) && foreign(t, to, languageOf, notIn));
}

/**
 * Texts in `to` (a language code), by the assistant's model, several at once; each kept. A text
 * already in `to`, or one the model could not do, stays as it was.
 */
export async function translateAll(texts: string[], to: string): Promise<string[]> {
  const { chat, languageName, missing } = await import("./ai.ts");
  const { languageOf, notIn } = await import("./jarvis.ts");
  if (missing("chat")) return texts;
  const target = to as Parameters<typeof notIn>[1];
  const key = (t: string) => `${to}|${t}`;
  const need = texts.filter(t => t.trim() && !translations.has(key(t)) && foreign(t, to, languageOf, notIn));
  const one = async (t: string) => {
    const answer = await chat(
      `You are a translator. Translate the user's text into ${languageName(to)}. Reply with the translation only: no quotes, no notes.`,
      [{ role: "user", content: t }],
    ).catch(() => "");
    const out = answer.replace(/^["“]|["”]$/g, "").trim();
    if (out && !notIn(out, target)) translations.set(key(t), out);
  };
  // The short ones (headlines) a few at a time, numbered; what comes back missing or still in
  // another language, one by one; the long ones (an article's paragraphs) one by one.
  const short = need.filter(t => t.length <= 220), long = need.filter(t => t.length > 220);
  for (let i = 0; i < short.length; i += 5) {
    const batch = short.slice(i, i + 5);
    const answer = await chat(
      `You are a translator. Translate each numbered text into ${languageName(to)}. ` +
        `Answer with the same numbers, one per line ("1. ..."), the translation only, nothing else.`,
      [{ role: "user", content: batch.map((t, k) => `${k + 1}. ${t.replace(/\s+/g, " ")}`).join("\n") }],
    ).catch(() => "");
    for (const m of answer.matchAll(/^\s*(\d+)[.)]\s*(.+)$/gm)) {
      const k = Number(m[1]) - 1, out = m[2].trim();
      if (batch[k] && out && !notIn(out, target) && out !== batch[k]) translations.set(key(batch[k]), out);
    }
    for (const t of batch) if (!translations.has(key(t))) await one(t);
  }
  for (const t of long) await one(t);
  return texts.map(t => translations.get(key(t)) ?? t);
}
