// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The Stocks app's quotes, shared: the app shows the watchlist (config `stocks`), the Dashboard's
 * Stocks and Chart widgets some of it. Yahoo Finance's public chart data, no key; prices in the
 * settings' currency.
 */
import { config } from "./config.ts";

const UA = { "User-Agent": "Mozilla/5.0 (glyphOS stocks)" };
export interface Quote {
  symbol: string; name: string; price: number; change: number; currency: string; points: number[];
  /** The company's own name ("Apple Inc."), its exchange ("NasdaqGS"), and the day's and the year's range (in `currency`). */
  longName?: string; exchange?: string;
  dayLow?: number; dayHigh?: number; yearLow?: number; yearHigh?: number; volume?: number;
}

const rates = new Map<string, { k: number; at: number }>();
async function rate(from?: string): Promise<number> {
  const to = config().currency;
  if (!to || !from || from === to) return 1;
  const base = from === "GBp" || from === "GBX" ? "GBP" : from;
  const scale = base !== from ? 0.01 : 1;
  const key = `${base}${to}`;
  const kept = rates.get(key);
  if (kept && Date.now() - kept.at < 3600_000) return kept.k * scale;
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${key}=X?range=1d&interval=1d`, { headers: UA });
  const k = r.ok ? (await r.json()).chart?.result?.[0]?.meta?.regularMarketPrice : null;
  if (typeof k !== "number") return scale;
  rates.set(key, { k, at: Date.now() });
  return k * scale;
}

/** "ENI.MI" → "ENI", "BTC-EUR" → "BTC". */
export const shortName = (sym: string) => sym.replace(/^\^/, "").replace(/\.[A-Z]+$/, "").replace(/-(EUR|USD)$/, "");

/** A symbol's price, its change today and its last five days (30 min points). */
const kept = new Map<string, { at: number; q: Promise<Quote> }>();
/**
 * The same quote asked again within 30 s (the Dashboard's widget, the Stocks app, Juno): the one
 * already fetched or on its way, not a new request.
 */
export function quote(symbol: string): Promise<Quote> {
  const k = kept.get(symbol);
  if (k && Date.now() - k.at < 30_000) return k.q;
  const q = fetchQuote(symbol);
  kept.set(symbol, { at: Date.now(), q });
  q.catch(() => kept.delete(symbol));
  return q;
}
/** The last quote fetched, at once (null if none): a screen drawn before the network answers. */
export async function lastQuote(symbol: string): Promise<Quote | null> {
  const k = kept.get(symbol);
  return k ? k.q.catch(() => null) : null;
}

async function fetchQuote(symbol: string): Promise<Quote> {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=30m`, { headers: UA });
  if (!r.ok) throw new Error(`${symbol}: ${r.status}`);
  const res = (await r.json()).chart?.result?.[0];
  const meta = res?.meta;
  const price = meta?.regularMarketPrice, prev = meta?.chartPreviousClose ?? meta?.previousClose;
  if (typeof price !== "number") throw new Error(`${symbol}: no price`);
  const k = await rate(meta?.currency);
  const points = ((res?.indicators?.quote?.[0]?.close ?? []) as (number | null)[]).filter((v): v is number => typeof v === "number").map(v => v * k);
  const n = (v: unknown) => (typeof v === "number" ? v * k : undefined);
  return {
    symbol, name: shortName(symbol), price: price * k, change: prev ? (price / prev - 1) * 100 : 0,
    currency: config().currency || meta?.currency || "", points,
    longName: meta?.longName || meta?.shortName || undefined, exchange: meta?.fullExchangeName || meta?.exchangeName || undefined,
    dayLow: n(meta?.regularMarketDayLow), dayHigh: n(meta?.regularMarketDayHigh),
    yearLow: n(meta?.fiftyTwoWeekLow), yearHigh: n(meta?.fiftyTwoWeekHigh),
    volume: typeof meta?.regularMarketVolume === "number" ? meta.regularMarketVolume : undefined,
  };
}

/** A price as the lists show it: 192.40, 1234. */
export const price = (v: number) => (v >= 1000 ? v.toFixed(0) : v.toFixed(2));
/** 45200000 → "45.2M". */
export const amount = (v: number) => v >= 1e9 ? `${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(0)}K` : String(Math.round(v));

export const money = (q: Quote) => {
  const p = q.price >= 1000 ? q.price.toFixed(0) : q.price.toFixed(2);
  return q.currency === "USD" ? `$${p}` : q.currency === "EUR" ? `${p} EUR` : `${p} ${q.currency}`.trim();
};
export const pct = (c: number) => `${c >= 0 ? "+" : ""}${c.toFixed(1)}%`;
