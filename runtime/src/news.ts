// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The News app's feeds and their headlines, shared: the app reads them, the Dashboard's News widget
 * shows the one it picked, the assistant reads them out. Fetched at most every few minutes.
 */
import { config } from "./config.ts";

export interface Feed { url: string; source: string }
export interface Headline { title: string; link: string; summary: string; date?: Date }

/** The News app's feeds (the widget's own one too, if it is not among them). */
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
