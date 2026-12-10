// SPDX-License-Identifier: GPL-3.0-or-later
/** Places by name, for the weather (Juno's questions, the weather's city). */

/** The user's language's country (it: Italy): a city there first ("Como" is Como, not the Comoros). */
const COUNTRY: Record<string, string> = { it: "IT", en: "GB", es: "ES", fr: "FR", de: "DE", pt: "PT" };

/** A city by its name (open-meteo's geocoding): a town, not a country or a region; in the user's country first, then the biggest. */
export async function findCity(name: string, l: string): Promise<{ name: string; latitude: number; longitude: number } | null> {
  const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=10&language=${l}`);
  if (!r.ok) return null;
  const all: any[] = (await r.json()).results ?? [];
  const towns = all.filter(h => /^PPL/.test(h.feature_code ?? "PPL"));
  const pool = towns.length ? towns : all;
  // The user's country counts ten times ("Nizza" is still Nice, not Nizza Monferrato).
  const score = (h: any) => (h.population ?? 1) * (h.country_code === COUNTRY[l.slice(0, 2)] ? 10 : 1);
  const best = pool.sort((a, b) => score(b) - score(a))[0];
  return best ? { name: best.name, latitude: best.latitude, longitude: best.longitude } : null;
}
