// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The air conditioners (Mitsubishi Electric, with their Wi-Fi adapter): on the home network,
 * straight to each adapter, no cloud and no account. The adapter answers on http://<it>/smart:
 * XML, encrypted (AES-128-CBC, a key every adapter shares), carrying the unit's own serial
 * frames in hex: how it is (on, mode, set temperature, fan; the room's temperature) and, the
 * other way, what to change.
 *
 * The protocol is the one worked out by pymitsubishi (MIT) for the MAC-577IF adapters; whether a
 * given adapter speaks it is found by asking it.
 */
import { config } from "./config.ts";

const KEY = new TextEncoder().encode("unregistered\0\0\0\0");
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const hex = (b: Uint8Array) => [...b].map(x => x.toString(16).padStart(2, "0")).join("");
const unhex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], h => parseInt(h, 16));
const key = () => crypto.subtle.importKey("raw", KEY, "AES-CBC", false, ["encrypt", "decrypt"]);

/** ISO 7816 padding (0x80, then zeros), which the browser's AES does not do: it adds its own block, dropped here. */
async function encrypt(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const padded = new Uint8Array((Math.floor(data.length / 16) + 1) * 16);
  padded.set(data);
  padded[data.length] = 0x80;
  const iv = crypto.getRandomValues(new Uint8Array(16));
  const out = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CBC", iv }, await key(), padded)).slice(0, padded.length);
  const all = new Uint8Array(16 + out.length);
  all.set(iv);
  all.set(out, 16);
  return b64(all);
}

async function decrypt(payload: string): Promise<string> {
  const all = unb64(payload.trim());
  const iv = all.slice(0, 16), body = all.slice(16);
  if (!body.length || body.length % 16) throw new Error("not the adapter's answer");
  // The browser wants its own padding at the end: one more block, made to decrypt to exactly that.
  const k = await key();
  const tail = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CBC", iv: body.slice(-16) }, k, new Uint8Array(16).fill(16))).slice(0, 16);
  const whole = new Uint8Array(body.length + 16);
  whole.set(body);
  whole.set(tail, body.length);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-CBC", iv }, k, whole));
  let end = plain.length;
  while (end > 0 && plain[end - 1] === 0) end--;
  if (end > 0 && plain[end - 1] === 0x80) end--;
  return new TextDecoder().decode(plain.slice(0, end));
}

async function ask(host: string, xml: string): Promise<string> {
  const stop = new AbortController();
  const t = setTimeout(() => stop.abort(), 6000);
  try {
    const r = await fetch(`http://${host}/smart`, {
      method: "POST", signal: stop.signal,
      headers: { "Content-Type": "text/plain;chrset=UTF-8", Accept: "*/*" },
      body: `<?xml version="1.0" encoding="UTF-8"?><ESV>${await encrypt(xml)}</ESV>`,
    });
    if (!r.ok) throw new Error(`it answered ${r.status}`);
    const m = /<ESV>([^<]+)<\/ESV>/.exec(await r.text());
    if (!m) throw new Error("not the answer of an adapter that speaks this");
    return decrypt(m[1]);
  } finally { clearTimeout(t); }
}

const checksum = (b: Uint8Array) => (0x100 - (b.slice(0, 20).reduce((a, x) => a + x, 0) % 0x100)) % 0x100;

export type Mode = "auto" | "heat" | "dry" | "cool" | "fan";
const MODES: Record<number, Mode> = { 0: "auto", 1: "heat", 2: "dry", 3: "cool", 7: "fan" };
const FANS = ["auto", "1", "2", "3", "", "4", "max"]; // the unit's own numbers: 4 is not one of them

interface State {
  on: boolean; mode: number; coarse: number; fine: number | null; fan: number; vane: number; lock: number; wide: number;
  room: number | null; outside: number | null;
}

function parse(xml: string): State {
  const frames = [...xml.matchAll(/<VALUE>([0-9a-fA-F]+)<\/VALUE>/g)].map(m => unhex(m[1]));
  const s: State = { on: false, mode: 0, coarse: 22, fine: null, fan: 0, vane: 0, lock: 0, wide: 0, room: null, outside: null };
  let general = false;
  for (const d of frames) {
    if (d.length < 21 || d[0] !== 0xfc || (d[1] !== 0x62 && d[1] !== 0x7b)) continue;
    if (d[5] === 0x02) {
      general = true;
      s.on = d[8] === 1; s.mode = d[9] & 0x07; s.coarse = 31 - d[10]; s.fan = d[11]; s.vane = d[12]; s.lock = d[13];
      s.wide = d[15] & 0x0f; s.fine = d[16] ? (d[16] - 0x80) / 2 : null;
    } else if (d[5] === 0x03) {
      const fine = (d[11] - 0x80) * 0.5, out = (d[10] - 0x80) * 0.5;
      s.room = fine === -64 ? 10 + d[8] : fine;
      s.outside = out === -64 ? null : out;
    }
  }
  if (!general) throw new Error("it did not say how it is");
  return s;
}

const POWER = 0x0100, MODE = 0x0200, TEMP = 0x0400, FAN = 0x0800, OUTSIDE = 0x0002;

/** The unit's own "set" frame: what changes is flagged, the rest restated as it is. */
export function command(s: State, what: number): Uint8Array {
  const c = new Uint8Array(20);
  c.set([0x41, 0x01, 0x30, 0x10, 0x01]);
  const flags = what | OUTSIDE;
  c[5] = flags >> 8; c[6] = flags & 0xff;
  c[7] = s.on ? 1 : 0; c[8] = s.mode;
  c[9] = 31 - Math.trunc(s.fine ?? s.coarse);
  c[10] = s.fan; c[11] = s.vane; c[15] = s.lock; c[17] = s.wide;
  c[18] = s.fine != null ? 0x80 + Math.trunc(s.fine * 2) : 0;
  c[19] = 0x41;
  const out = new Uint8Array(22);
  out[0] = 0xfc;
  out.set(c, 1);
  out[21] = checksum(c);
  return out;
}

/** "Living room=192.168.1.40, Bedroom=192.168.1.41": the units, by the name the user gave each. */
function units(): { name: string; host: string }[] {
  return (config().ai.keys?.aircon ?? "").split(/[,;\n]+/).map(x => x.trim()).filter(Boolean).map((x, i) => {
    const m = /^(.*?)\s*[=:]\s*(\S+)$/.exec(x);
    return m ? { name: m[1].trim(), host: m[2] } : { name: `${i + 1}`, host: x };
  });
}
export const hasAircon = () => units().length > 0;

function pick(room: string): { name: string; host: string }[] {
  const all = units();
  if (!all.length) throw new Error("No air conditioner: Settings, Keys, Air conditioners (a name and the address of each, on the home network).");
  const w = room.trim().toLowerCase();
  if (!w || /^(all|tutti|todos|tous|alle|both|entrambi)$/.test(w)) return all;
  const hit = all.filter(u => u.name.toLowerCase() === w);
  const near = hit.length ? hit : all.filter(u => u.name.toLowerCase().includes(w) || w.includes(u.name.toLowerCase()));
  if (!near.length) throw new Error(`No air conditioner called "${room}": there are ${all.map(u => u.name).join(", ")}.`);
  return near;
}

const say = (name: string, s: State) =>
  `${name}: ${s.on ? `on, ${MODES[s.mode] ?? "?"}, set to ${s.fine ?? s.coarse} °C, fan ${FANS[s.fan] || s.fan}` : "off"}` +
  `${s.room != null ? `; the room is at ${s.room} °C` : ""}${s.outside != null ? `, outside ${s.outside} °C` : ""}.`;

export interface Change { on?: boolean; mode?: Mode; temperature?: number; fan?: string }

/** How one, or each, is; or a change made to it, and how it is after. As text for Juno. */
export async function aircon(room: string, change?: Change): Promise<string> {
  let list;
  try { list = pick(room); } catch (e) { return (e as Error).message; }
  const out: string[] = [];
  for (const u of list) {
    try {
      let s = parse(await ask(u.host, "<CSV></CSV>"));
      if (change && Object.keys(change).length) {
        let what = 0;
        if (change.on != null) { s.on = change.on; what |= POWER; }
        if (change.mode) {
          const m = Object.entries(MODES).find(([, v]) => v === change.mode);
          if (m) { s.mode = Number(m[0]); what |= MODE; }
        }
        if (change.temperature != null && Number.isFinite(change.temperature)) {
          const t = Math.max(16, Math.min(31, Math.round(change.temperature * 2) / 2));
          s.fine = t; s.coarse = Math.trunc(t); what |= TEMP;
        }
        if (change.fan) {
          const k = FANS.indexOf(String(change.fan).toLowerCase());
          if (k >= 0 && FANS[k]) { s.fan = k; what |= FAN; }
        }
        // Asked for a temperature or a mode with it off: on, too (that is what was meant).
        if (what && !(what & POWER) && !s.on && (what & (TEMP | MODE))) { s.on = true; what |= POWER; }
        if (!what) { out.push(`${u.name}: nothing to change in that.`); continue; }
        const answer = await ask(u.host, `<CSV><CODE><VALUE>${hex(command(s, what))}</VALUE></CODE></CSV>`);
        try { s = { ...parse(answer), room: s.room, outside: s.outside }; } catch { /* it took it; how it is now, as sent */ }
        out.push(`Done. ${say(u.name, s)}`);
      } else out.push(say(u.name, s));
    } catch (e) {
      const m = (e as Error).name === "AbortError" ? "no answer" : (e as Error).message;
      out.push(`${u.name}: not reached (${m}). Off the home Wi-Fi, a wrong address, or an adapter that does not take commands from the home network.`);
    }
  }
  return out.join(" ");
}
