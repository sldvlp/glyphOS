// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The house: the appliances Juno can look at and set. For now LG's (ThinQ): the ones the user has
 * in LG's own app, through LG's public ThinQ Connect API and a personal access token he makes
 * himself (https://connect-pat.lgthinq.com) and keeps in the settings (Keys). The requests go
 * from this phone to LG's servers and nowhere else. Televisions are not in that API.
 *
 * The calls and their shapes are LG's own client's (thinqconnect, Apache-2.0): the same headers,
 * the same public application key.
 */
import { config } from "./config.ts";

const API_KEY = "v6GFvkweNo7DK7yD3ylIZ9w52aKBU0eJ7wLXkSR3"; // LG's public one, the same for everybody
// LG's regions: Europe, the Middle East and Africa; the Americas; Asia and the Pacific.
const AMERICAS = "US CA MX BR AR CL CO PE EC VE UY PY BO CR PA DO GT HN SV NI PR";
const EUROPE = "IT FR DE ES PT GB IE NL BE LU CH AT DK SE NO FI IS PL CZ SK HU RO BG GR HR SI RS BA ME MK AL EE LV LT UA TR IL SA AE EG ZA MA TN DZ NG KE CY MT";
const region = (country: string) => (AMERICAS.includes(country) ? "aic" : EUROPE.includes(country) ? "eic" : "kic");

export interface Appliance { id: string; name: string; type: string; model: string }

const lg = () => {
  const k = config().ai.keys;
  const token = k?.lg?.trim();
  if (!token) throw new Error("No LG token: Settings, Keys, LG ThinQ.");
  return { token, country: (k?.lgCountry || "IT").trim().toUpperCase() };
};
export const hasHome = () => !!config().ai.keys?.lg?.trim();

let client = "";
function clientId(): string {
  if (!client) client = `glyphos-${crypto.randomUUID()}`;
  return client;
}
function messageId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function call(method: "GET" | "POST", endpoint: string, body?: unknown): Promise<any> {
  const { token, country } = lg();
  const r = await fetch(`https://api-${region(country)}.lgthinq.com/${endpoint}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`, "x-country": country, "x-message-id": messageId(), "x-client-id": clientId(),
      "x-api-key": API_KEY, "x-service-phase": "OP",
      ...(body ? { "Content-Type": "application/json", "x-conditional-control": "true" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`LG: ${j?.error?.message ?? r.status}${j?.error?.code ? ` (${j.error.code})` : ""}`);
  return j?.response;
}

let listed: { at: number; all: Appliance[] } | null = null;
export async function appliances(): Promise<Appliance[]> {
  if (listed && Date.now() - listed.at < 10 * 60_000) return listed.all;
  const all = ((await call("GET", "devices")) as any[] ?? []).map(d => ({
    id: String(d.deviceId), name: String(d.deviceInfo?.alias ?? d.deviceInfo?.modelName ?? "?"),
    type: String(d.deviceInfo?.deviceType ?? "").replace(/^DEVICE_/, "").toLowerCase().replace(/_/g, " "), model: String(d.deviceInfo?.modelName ?? ""),
  }));
  listed = { at: Date.now(), all };
  return all;
}

/** The one meant: by its name in LG's app, or by what it is ("fridge", "refrigerator"). */
async function pick(what: string): Promise<Appliance> {
  const all = await appliances();
  const w = what.toLowerCase().trim();
  const kind = /frig|fridge|freez|congel|k[üu]hl|gelad|nevera|r[ée]frig/.test(w) ? "refrigerator" : w;
  const a = all.find(d => d.name.toLowerCase() === w) ?? all.find(d => d.type.includes(kind)) ?? all.find(d => d.name.toLowerCase().includes(w));
  if (!a) throw new Error(`No "${what}" among LG's appliances: ${all.map(d => `${d.name} (${d.type})`).join(", ") || "none"}.`);
  return a;
}

/** Every appliance and how it is now, as text for Juno. */
export async function homeStatus(): Promise<string> {
  const all = await appliances();
  if (!all.length) return "LG's account has no appliances this token can see.";
  const out: string[] = [];
  for (const d of all) {
    const s = await call("GET", `devices/${d.id}/state`).catch(e => ({ error: (e as Error).message }));
    out.push(`${d.name} (${d.type}): ${JSON.stringify(s).slice(0, 700)}`);
  }
  return out.join("\n");
}

/** The fridge's or the freezer's temperature, in Celsius. What LG answered, as it is. */
export async function fridgeTemperature(device: string, compartment: "fridge" | "freezer", celsius: number): Promise<string> {
  const d = await pick(device || "fridge");
  const location = compartment === "freezer" ? "FREEZER" : "FRIDGE";
  // What this one takes, if its profile says (the range differs by model): a refusal with the range in it.
  const profile = await call("GET", `devices/${d.id}/profile`).catch(() => null);
  const spot = (profile?.property?.temperatureInUnits as any[] | undefined)?.find(p => p.locationName === location);
  const range = spot?.targetTemperatureC?.value?.w;
  if (range && typeof range.min === "number" && (celsius < range.min || celsius > range.max)) {
    return `Not done: the ${compartment} of ${d.name} takes ${range.min} to ${range.max} °C.`;
  }
  await call("POST", `devices/${d.id}/control`, { temperatureInUnits: { locationName: location, targetTemperatureC: celsius, unit: "C" } });
  // What is safe for the food: said with the setting, not instead of it (the choice is the user's).
  const risky = compartment === "freezer" ? celsius > -18 : celsius > 5;
  const warning = !risky ? "" : compartment === "freezer"
    ? " WARNING, tell the user: frozen food is meant to be kept at -18 °C or colder; warmer than that it keeps for less time and can spoil."
    : " WARNING, tell the user: a fridge above 5 °C lets food spoil sooner (meat, fish and dairy first); 4 °C or colder is the safe setting.";
  return `Done: ${d.name}, ${compartment} set to ${celsius} °C.${warning}`;
}

/** Express freeze, express fridge, eco: on or off. */
export async function fridgeMode(device: string, mode: "express_freeze" | "express_fridge" | "eco", on: boolean): Promise<string> {
  const d = await pick(device || "fridge");
  const body = mode === "eco" ? { ecoFriendly: { ecoFriendlyMode: on } } : { refrigeration: mode === "express_freeze" ? { expressMode: on } : { expressFridge: on } };
  await call("POST", `devices/${d.id}/control`, body);
  return `Done: ${d.name}, ${mode.replace("_", " ")} ${on ? "on" : "off"}.`;
}
