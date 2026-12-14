// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The home connection: an Iliadbox (Iliad's router: Freebox OS, the same local API as the French
 * Freebox). Juno asks it how the line is and can restart it, from the home Wi-Fi only and
 * straight to the box. The first time, the box asks on its own display whether to let this in
 * (a button to press there); to restart it the box also wants "modify the settings" allowed for
 * glyphOS, in its own page (access management, applications).
 *
 * The other half, for anywhere: whether the internet answers at all, and how fast.
 */
import { config, updateConfig } from "./config.ts";

const APP = { app_id: "org.glyphos.juno", app_name: "glyphOS Juno", app_version: "1", device_name: "glyphOS" };
const keys = () => config().ai.keys ?? {};
/** A router set up (its address written, or already let in): without one Juno has no router to restart. */
export const hasRouter = () => !!(keys().iliad?.trim() || keys().iliadToken);
const box = () => (keys().iliad?.trim() || "192.168.1.254").replace(/^https?:\/\//, "").replace(/\/$/, "");

let base = "";
async function api(): Promise<string> {
  if (base) return base;
  const r = await timed(`http://${box()}/api_version`, {}, 4000);
  const v = (await r.json()) as { api_base_url?: string; api_version?: string };
  base = `http://${box()}${v.api_base_url ?? "/api/"}v${(v.api_version ?? "8").split(".")[0]}/`;
  return base;
}

async function timed(url: string, init: RequestInit, ms: number): Promise<Response> {
  const stop = new AbortController();
  const t = setTimeout(() => stop.abort(), ms);
  try { return await fetch(url, { ...init, signal: stop.signal }); } finally { clearTimeout(t); }
}

async function call(path: string, init: RequestInit = {}, session?: string): Promise<any> {
  const r = await timed((await api()) + path, {
    ...init,
    headers: { ...(init.body ? { "Content-Type": "application/json" } : {}), ...(session ? { "X-Fbx-App-Auth": session } : {}) },
  }, 6000);
  const j = (await r.json().catch(() => null)) as { success?: boolean; result?: any; msg?: string; error_code?: string } | null;
  if (!j?.success) throw Object.assign(new Error(j?.msg ?? `the box answered ${r.status}`), { code: j?.error_code });
  return j.result;
}

async function hmacSha1(key: string, message: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(message)));
  return [...sig].map(b => b.toString(16).padStart(2, "0")).join("");
}

/** Being let in: asked once, the answer given on the box itself (a minute and a half to do it). */
let asking: Promise<void> | null = null;
function askToBeLetIn(): void {
  if (asking) return;
  asking = (async () => {
    const a = await call("login/authorize/", { method: "POST", body: JSON.stringify(APP) });
    for (let i = 0; i < 45; i++) {
      await new Promise(r => setTimeout(r, 2000));
      const s = await call(`login/authorize/${a.track_id}`).catch(() => null);
      if (s?.status === "granted") {
        await updateConfig({ ai: { ...config().ai, keys: { ...keys(), iliadToken: a.app_token } } });
        return;
      }
      if (s && s.status !== "pending") return;
    }
  })().catch(() => {}).finally(() => { asking = null; });
}

const NOT_IN = "The box has to let Juno in, once: a request is on the Iliadbox's display now, confirm it there within a minute, then ask again.";

async function session(): Promise<{ token: string; may: Record<string, boolean> }> {
  const token = keys().iliadToken;
  if (!token) { askToBeLetIn(); throw new Error(NOT_IN); }
  const { challenge } = await call("login/");
  try {
    const s = await call("login/session/", { method: "POST", body: JSON.stringify({ app_id: APP.app_id, password: await hmacSha1(token, challenge) }) });
    return { token: s.session_token, may: s.permissions ?? {} };
  } catch (e) {
    // No longer let in (removed on the box): asked again.
    await updateConfig({ ai: { ...config().ai, keys: { ...keys(), iliadToken: undefined } } });
    askToBeLetIn();
    throw new Error(NOT_IN);
  }
}

/** Whether the internet answers, and in how long: from wherever the phone is. */
async function reach(): Promise<string> {
  const t0 = Date.now();
  try {
    await timed("https://www.gstatic.com/generate_204", { cache: "no-store" }, 5000);
    const ms = Date.now() - t0;
    return `The internet answers from this phone in ${ms} ms${ms > 1500 ? " (slow)" : ""}.`;
  } catch {
    return "The internet does not answer from this phone.";
  }
}

const mbit = (bitsPerSecond: number) => `${(bitsPerSecond / 1e6).toFixed(bitsPerSecond < 1e7 ? 1 : 0)} Mbit/s`;

/** How the connection is: the internet from here, and the line as the box at home sees it. */
export async function internetStatus(): Promise<string> {
  const out = [await reach()];
  if (!hasRouter()) return out[0]; // no router set up (Settings → Home): only what the phone sees
  try {
    const s = await session();
    const c = await call("connection/", {}, s.token);
    const sys = await call("system/", {}, s.token).catch(() => null);
    out.push(
      `The Iliadbox: line ${c.state === "up" ? "up" : `NOT up (${c.state})`}${c.media ? `, ${c.media}` : ""}` +
      (c.bandwidth_down ? `, ${mbit(c.bandwidth_down)} down and ${mbit(c.bandwidth_up)} up` : "") +
      (typeof c.rate_down === "number" ? `; in use now ${mbit(c.rate_down * 8)} down, ${mbit(c.rate_up * 8)} up` : "") +
      (sys?.uptime ? `; on for ${sys.uptime}` : "") + ".",
    );
  } catch (e) {
    const m = (e as Error).message;
    out.push(m === NOT_IN ? m : `The Iliadbox does not answer (${m}): the phone is not on the home Wi-Fi, or the box is off.`);
  }
  return out.join(" ");
}

/** Restarts the box. The internet at home is gone for the couple of minutes it takes. */
export async function restartRouter(): Promise<string> {
  let s;
  try { s = await session(); } catch (e) {
    const m = (e as Error).message;
    return m === NOT_IN ? m : `Not done: the Iliadbox does not answer (${m}). It can only be restarted from the home Wi-Fi.`;
  }
  if (s.may.settings === false) {
    return "Not done: the box lets Juno look but not change. In the box's page (myiliadbox.iliad.it, access management, applications, glyphOS Juno) allow \"modify the settings\", then ask again.";
  }
  try {
    await call("system/reboot/", { method: "POST" }, s.token);
    return "Done: the Iliadbox is restarting. The internet at home is back in two or three minutes.";
  } catch (e) {
    return `Not done: the box refused (${(e as Error).message}).`;
  }
}
