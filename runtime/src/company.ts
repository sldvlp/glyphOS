// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * A company behind a symbol: who it is (Wikipedia, in the user's language), its sector, and the
 * symbol for a name ("Apple" → AAPL). Yahoo Finance's public search and Wikipedia: no keys.
 * The Stocks app's third page and Juno ("parlami di Nvidia", "aggiungi Ferrari alla borsa").
 */
const UA = { "User-Agent": "Mozilla/5.0 (glyphOS stocks)" };

export interface Found { symbol: string; name: string; exchange: string; kind: string; sector?: string; industry?: string }

/** Symbols for what is said: a name ("apple", "ferrari"), or a symbol already ("AAPL", "ENI.MI"). */
export async function findSymbols(q: string): Promise<Found[]> {
  const r = await fetch(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=6&newsCount=0&listsCount=0`, { headers: UA });
  if (!r.ok) throw new Error(`search ${r.status}`);
  const quotes = ((await r.json()).quotes ?? []) as any[];
  return quotes
    .filter(x => x.symbol && /^(EQUITY|ETF|INDEX|CRYPTOCURRENCY|MUTUALFUND|FUTURE|CURRENCY)$/.test(x.quoteType ?? ""))
    .map(x => ({
      symbol: String(x.symbol), name: String(x.longname || x.shortname || x.symbol), exchange: String(x.exchDisp || x.exchange || ""),
      kind: String(x.quoteType), sector: x.sectorDisp || x.sector || undefined, industry: x.industryDisp || x.industry || undefined,
    }));
}

/** The best symbol for a name: the one called exactly so, else the first share. */
export async function findSymbol(q: string): Promise<Found | null> {
  const clean = q.trim().replace(/[.?!]+$/, "");
  if (!clean) return null;
  const all = await findSymbols(clean).catch(() => [] as Found[]);
  const up = clean.toUpperCase();
  return all.find(f => f.symbol === up) ?? all.find(f => f.kind === "EQUITY") ?? all[0] ?? null;
}

export interface About { name: string; sector?: string; industry?: string; summary?: string }
const abouts = new Map<string, Promise<About>>();

/** Who a company is: its sector, and two sentences from Wikipedia in `lang` (English failing that). */
export function about(symbol: string, lang = "it", nameHint?: string): Promise<About> {
  const key = `${symbol}:${lang}`;
  let p = abouts.get(key);
  if (!p) {
    p = fetchAbout(symbol, lang, nameHint);
    abouts.set(key, p);
    p.catch(() => abouts.delete(key));
  }
  return p;
}

async function fetchAbout(symbol: string, lang: string, nameHint?: string): Promise<About> {
  const f = (await findSymbols(symbol).catch(() => [] as Found[])).find(x => x.symbol === symbol);
  const name = f?.name ?? nameHint ?? symbol;
  // "Apple Inc." → "Apple Inc", the encyclopedia's own words for it.
  const plain = name.replace(/\b(Inc|Corp|Corporation|N\.?V|S\.?p\.?A|SpA|S\.?A|AG|SE|plc|PLC|Ltd|Limited|Holding|Holdings|Group|Co)\b\.?/g, "").replace(/[,.]+\s*$/, "").trim();
  let summary: string | undefined;
  for (const l of lang === "en" ? ["en"] : [lang, "en"]) {
    summary = await wiki(plain || name, l).catch(() => undefined);
    if (summary) break;
  }
  return { name, sector: f?.sector, industry: f?.industry, summary };
}

async function wiki(name: string, lang: string): Promise<string | undefined> {
  const s = await fetch(`https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(name)}&srlimit=1&format=json&origin=*`, { headers: UA });
  if (!s.ok) return undefined;
  const title = (await s.json()).query?.search?.[0]?.title;
  if (!title) return undefined;
  const r = await fetch(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`, { headers: UA });
  if (!r.ok) return undefined;
  const text = String((await r.json()).extract ?? "").replace(/\s*\([^)]*\)/g, "").replace(/\s+/g, " ").trim();
  if (!text) return undefined;
  // Two sentences at most: what fits on the lens.
  const sentences = text.match(/[^.!?]+[.!?]+(\s|$)/g) ?? [text];
  return sentences.slice(0, 2).join("").trim();
}

/**
 * The symbol to follow for what was typed in the Stocks list: a Yahoo symbol as it is ("AAPL",
 * "ENI.MI"), a ticker as a broker shows it ("VGLA": Yahoo wants its exchange too, "VGLA.DE"), an
 * ISIN ("IE000VAHT5T0") or a name. Among the same thing on several exchanges, the European ones
 * first (Milan, Xetra, Amsterdam, Paris, London). Null: nothing by that name.
 */
const EXCHANGES = [".MI", ".DE", ".AS", ".PA", ".L", ".SW", ".F"];
export async function resolveSymbol(typed: string, works: (symbol: string) => Promise<unknown>): Promise<string | null> {
  const up = typed.trim().toUpperCase();
  if (!up) return null;
  const isin = /^[A-Z]{2}[A-Z0-9]{9}\d$/.test(up);
  if (!isin && await works(up).then(() => true, () => false)) return up;
  const all = await findSymbols(up).catch(() => [] as Found[]);
  const rank = (f: Found) => { const k = EXCHANGES.findIndex(e => f.symbol.endsWith(e)); return k < 0 ? EXCHANGES.length : k; };
  const same = isin ? all : all.filter(f => f.symbol === up || f.symbol.startsWith(`${up}.`));
  const pick = [...(same.length ? same : all)].sort((a, b) => rank(a) - rank(b));
  for (const f of pick.slice(0, 4)) {
    if (await works(f.symbol).then(() => true, () => false)) return f.symbol;
  }
  return null;
}
