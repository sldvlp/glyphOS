// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The television (LG, webOS): on the home network, straight to it, no cloud. It listens on a
 * WebSocket (port 3001, a certificate it signs itself); the first time it asks on its screen
 * whether to let this in, and gives a key that is kept for the times after. Commands are
 * "ssap://" requests. Turning it on is Wake-on-LAN (it has to allow it: Settings, General,
 * Devices, TV management, "Turn on via Wi-Fi", the wording changes by year).
 *
 * The protocol is the one every open client uses (the pairing message is aiowebostv's, MIT).
 */
import { config, updateConfig } from "./config.ts";
import { platform } from "./platform.ts";

const PAIRING = "{\"forcePairing\":false,\"manifest\":{\"appVersion\":\"1.1\",\"manifestVersion\":1,\"permissions\":[\"APP_TO_APP\",\"CLOSE\",\"CONTROL_AUDIO\",\"CONTROL_DISPLAY\",\"CONTROL_INPUT_JOYSTICK\",\"CONTROL_INPUT_MEDIA_PLAYBACK\",\"CONTROL_INPUT_MEDIA_RECORDING\",\"CONTROL_INPUT_TEXT\",\"CONTROL_INPUT_TV\",\"CONTROL_MOUSE_AND_KEYBOARD\",\"CONTROL_POWER\",\"CONTROL_TV_SCREEN\",\"LAUNCH\",\"LAUNCH_WEBAPP\",\"READ_APP_STATUS\",\"READ_COUNTRY_INFO\",\"READ_CURRENT_CHANNEL\",\"READ_INPUT_DEVICE_LIST\",\"READ_INSTALLED_APPS\",\"READ_LGE_SDX\",\"READ_LGE_TV_INPUT_EVENTS\",\"READ_NETWORK_STATE\",\"READ_NOTIFICATIONS\",\"READ_POWER_STATE\",\"READ_RUNNING_APPS\",\"READ_SETTINGS\",\"READ_TV_CHANNEL_LIST\",\"READ_TV_CURRENT_TIME\",\"READ_UPDATE_INFO\",\"SEARCH\",\"TEST_OPEN\",\"TEST_PROTECTED\",\"TEST_SECURE\",\"UPDATE_FROM_REMOTE_APP\",\"WRITE_NOTIFICATION_ALERT\",\"WRITE_NOTIFICATION_TOAST\",\"WRITE_SETTINGS\"]},\"pairingType\":\"PROMPT\"}";

const keys = () => config().ai.keys ?? {};
export const hasTv = () => !!keys().tv?.trim();
const host = () => {
  const h = keys().tv?.trim();
  if (!h) throw new Error("No television: Settings, Keys, LG TV (its address on the home network).");
  return h;
};

interface Link { request(uri: string, payload?: unknown): Promise<any>; close(): void }

async function socket(url: string, on: { text(t: string): void; closed(error?: string): void }) {
  const lan = platform().lanSocket;
  if (lan) return lan(url, on);
  // No native side (the computer): the plain one, which only the unencrypted port takes.
  const ws = new WebSocket(url.replace("wss://", "ws://").replace(":3001", ":3000"));
  ws.onmessage = e => on.text(String(e.data));
  ws.onclose = () => on.closed();
  ws.onerror = () => on.closed("no answer");
  await new Promise<void>((yes, no) => { ws.onopen = () => yes(); setTimeout(() => no(new Error("no answer")), 5000); });
  return { send: async (t: string) => ws.send(t), close: () => ws.close() };
}

/** Connected and let in. The first time, somebody has to say yes on the television (a minute). */
async function connect(): Promise<Link> {
  const waiting = new Map<string, { yes(v: any): void; no(e: Error): void }>();
  let registered: ((key: string) => void) | null = null, refused: ((e: Error) => void) | null = null;
  let n = 0;
  const s = await Promise.race([
    socket(`wss://${host()}:3001`, {
      text(t) {
        let m: any;
        try { m = JSON.parse(t); } catch { return; }
        if (m.type === "registered") return registered?.(m.payload?.["client-key"] ?? "");
        if (m.id === "register0" && m.type === "error") return refused?.(new Error(`the television said no (${m.error ?? "refused"})`));
        const w = waiting.get(m.id);
        if (!w) return;
        waiting.delete(m.id);
        if (m.type === "error" || m.payload?.returnValue === false) w.no(new Error(`TV: ${m.error ?? m.payload?.errorText ?? "refused"}`));
        else w.yes(m.payload);
      },
      closed(error) {
        const e = new Error(error ? `TV: ${error}` : "the television closed the line");
        refused?.(e);
        for (const w of waiting.values()) w.no(e);
        waiting.clear();
      },
    }),
    new Promise<never>((_, no) => setTimeout(() => no(new Error("The television does not answer: off, or not at that address.")), 6000)),
  ]);
  const key = keys().tvKey;
  const got = new Promise<string>((yes, no) => { registered = yes; refused = no; });
  await s.send(JSON.stringify({ type: "register", id: "register0", payload: { ...JSON.parse(PAIRING), ...(key ? { "client-key": key } : {}) } }));
  const newKey = await Promise.race([
    got,
    new Promise<never>((_, no) => setTimeout(() => no(new Error("Nobody said yes on the television: look at its screen and try again.")), key ? 8000 : 60000)),
  ]).catch(e => { s.close(); throw e; });
  if (newKey && newKey !== key) await updateConfig({ ai: { ...config().ai, keys: { ...keys(), tvKey: newKey } } });
  const link: Link = {
    request(uri, payload) {
      const id = `g${++n}`;
      return new Promise((yes, no) => {
        waiting.set(id, { yes, no });
        setTimeout(() => { if (waiting.delete(id)) no(new Error("TV: no answer")); }, 6000);
        s.send(JSON.stringify({ type: "request", id, uri: `ssap://${uri}`, payload: payload ?? {} })).catch(no);
      });
    },
    close: () => s.close(),
  };
  // Its MAC, for turning it on another time (Wake-on-LAN): asked once.
  if (!keys().tvMac) {
    const info = await link.request("com.webos.service.update/getCurrentSWInformation").catch(() => null);
    const mac = String(info?.device_id ?? "");
    if (/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(mac)) await updateConfig({ ai: { ...config().ai, keys: { ...keys(), tvMac: mac } } });
  }
  return link;
}

async function withTv<T>(f: (tv: Link) => Promise<T>): Promise<T> {
  const tv = await connect();
  try { return await f(tv); } finally { tv.close(); }
}

/**
 * Something to watch, by its name: found on the web from the phone, then opened on the television
 * by the link each app takes. YouTube: the first video for the words. Netflix: the title's page
 * (it plays, or goes on from where it was left). A season or an episode by number, and the other
 * apps (Disney+, Prime Video), have no such link: the app is opened and that is said.
 */
async function find(app: "youtube" | "netflix", what: string, search: (q: string) => Promise<{ title: string; url: string }[]>): Promise<{ id: string; title: string } | null> {
  if (app === "youtube") {
    const r = await fetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(what)}&hl=en`, { headers: { Cookie: "SOCS=CAI; CONSENT=YES+1", "Accept-Language": "en" } });
    const html = await r.text();
    const m = /"videoRenderer":\{"videoId":"([\w-]{11})".{0,1200}?"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/.exec(html) ?? /"videoId":"([\w-]{11})"()/.exec(html);
    return m ? { id: m[1], title: m[2] ? JSON.parse(`"${m[2]}"`) : what } : null;
  }
  for (const hit of await search(`${what} netflix.com/title`)) {
    const m = /netflix\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?title\/(\d+)/i.exec(hit.url);
    if (m) return { id: m[1], title: hit.title.replace(/\s*[|\-–]\s*Netflix.*$/i, "").replace(/^Watch\s+/i, "") || what };
  }
  return null;
}

/** Puts something on, by name: the television's app opened on it. */
export async function watch(what: string, app: string, search: (q: string) => Promise<{ title: string; url: string }[]>): Promise<string> {
  const a = /netflix/i.test(app) ? "netflix" : /you ?tube/i.test(app) || !app ? "youtube" : null;
  if (!what.trim()) return "Not done: what to watch?";
  if (!a) {
    const opened = await tv("open", app);
    return `${opened} "${what}" cannot be opened by name in ${app}: only YouTube and Netflix take a link. From here: its search, then the tv tool's "type" and "key".`;
  }
  const hit = await find(a, what, search).catch(() => null);
  if (!hit) return `Not done: "${what}" was not found for ${a === "netflix" ? "Netflix" : "YouTube"}.`;
  return withTv(async t => {
    await t.request("system.launcher/launch", a === "youtube"
      ? { id: "youtube.leanback.v4", contentId: `v=${hit.id}` }
      : { id: "netflix", contentId: `m=http://api.netflix.com/catalog/titles/movies/${hit.id}&source_type=4` });
    return a === "youtube"
      ? `Done: "${hit.title}" is on, on YouTube.`
      : `Done: "${hit.title}" is open on Netflix (it starts, or asks who is watching first). A given season or episode cannot be chosen from here.`;
  });
}

export type TvAction = "on" | "off" | "volume" | "volume_up" | "volume_down" | "mute" | "unmute" | "play" | "pause" | "stop" | "open" | "status" | "message" | "channel_up" | "channel_down" | "channel" | "key" | "type";

/* The remote's buttons, as the television names them. */
const KEYS: Record<string, string> = {
  up: "UP", down: "DOWN", left: "LEFT", right: "RIGHT", ok: "ENTER", enter: "ENTER", select: "ENTER", back: "BACK", home: "HOME", exit: "EXIT",
  menu: "MENU", info: "INFO", play: "PLAY", pause: "PAUSE", stop: "STOP", forward: "FASTFORWARD", rewind: "REWIND", red: "RED", green: "GREEN", yellow: "YELLOW", blue: "BLUE",
};

/** One thing done on the television, and what came of it, as text for Juno. */
export async function tv(action: TvAction, value?: string | number): Promise<string> {
  if (action === "on") {
    const mac = keys().tvMac, wake = platform().wake;
    if (!mac) return "Not done: the television has to be reached once while it is on (so its address for waking is known).";
    if (!wake) return "Not done: this device cannot wake the television.";
    await wake(host(), mac);
    return "Asked to turn on (it takes a few seconds; it has to allow turning on over Wi-Fi in its settings).";
  }
  return withTv(async t => {
    switch (action) {
      case "off": await t.request("system/turnOff"); return "Done: the television is off.";
      case "volume": {
        const v = Math.max(0, Math.min(100, Math.round(Number(value))));
        if (!Number.isFinite(v)) return "Not done: which volume, 0 to 100?";
        await t.request("audio/setVolume", { volume: v });
        return `Done: volume ${v}.`;
      }
      case "volume_up": await t.request("audio/volumeUp"); return "Done: volume up.";
      case "volume_down": await t.request("audio/volumeDown"); return "Done: volume down.";
      case "mute": await t.request("audio/setMute", { mute: true }); return "Done: muted.";
      case "unmute": await t.request("audio/setMute", { mute: false }); return "Done: sound back.";
      case "play": await t.request("media.controls/play"); return "Done: playing.";
      case "pause": await t.request("media.controls/pause"); return "Done: paused.";
      case "stop": await t.request("media.controls/stop"); return "Done: stopped.";
      case "channel_up": await t.request("tv/channelUp"); return "Done: next channel.";
      case "channel_down": await t.request("tv/channelDown"); return "Done: previous channel.";
      case "channel": {
        // By its number, or by its name among the television's own channels.
        const want = String(value ?? "").trim();
        if (!want) return "Not done: which channel?";
        const list = ((await t.request("tv/getChannelList").catch(() => null))?.channelList ?? []) as { channelId: string; channelNumber: string; channelName: string }[];
        const tidy = (x: string) => x.toLowerCase().replace(/\s+/g, "");
        const hit = /^\d+$/.test(want) ? list.find(c => c.channelNumber === want) : list.find(c => tidy(c.channelName) === tidy(want)) ?? list.find(c => tidy(c.channelName).includes(tidy(want)));
        if (hit) { await t.request("tv/openChannel", { channelId: hit.channelId }); return `Done: channel ${hit.channelNumber}, ${hit.channelName}.`; }
        if (/^\d+$/.test(want)) { await t.request("tv/openChannel", { channelNumber: want }); return `Done: channel ${want}.`; }
        return `Not done: no channel "${want}" on the television.`;
      }
      case "key": {
        // The remote's own buttons, one or several in a row ("down down ok"): for moving inside an
        // app (a series, a season, an episode), which the television lets nobody open by name.
        const names = String(value ?? "").toLowerCase().split(/[\s,]+/).filter(Boolean);
        const codes = names.map(n => KEYS[n]);
        if (!names.length || codes.some(c => !c)) return `Not done: the buttons are ${Object.keys(KEYS).join(", ")}.`;
        const path = (await t.request("com.webos.service.networkinput/getPointerInputSocket"))?.socketPath as string | undefined;
        if (!path) return "Not done: the television gave no remote.";
        const remote = await socket(path, { text() {}, closed() {} });
        try {
          for (const c of codes) { await remote.send(`type:button\nname:${c}\n\n`); await new Promise(r => setTimeout(r, 350)); }
        } finally { remote.close(); }
        return `Done: pressed ${names.join(", ")}.`;
      }
      case "type": {
        // Into the field the television has open (a search box, its keyboard on screen).
        const text = String(value ?? "");
        if (!text) return "Not done: what to write?";
        await t.request("com.webos.service.ime/insertText", { text, replace: 0 });
        await t.request("com.webos.service.ime/sendEnterKey").catch(() => null);
        return `Done: wrote "${text}" (it lands only if a search box is open on the television).`;
      }
      case "message": await t.request("system.notifications/createToast", { message: String(value ?? "") }); return "Done: shown on the television.";
      case "open": {
        // An app or an input, by its name on the television ("Netflix", "YouTube", "HDMI 2", "Live TV").
        const want = String(value ?? "").toLowerCase().replace(/\s+/g, "");
        const all = ((await t.request("com.webos.applicationManager/listLaunchPoints"))?.launchPoints ?? []) as { id: string; title: string }[];
        const tidy = (x: string) => x.toLowerCase().replace(/\s+/g, "");
        const hit = all.find(a => tidy(a.title) === want) ?? all.find(a => tidy(a.title).includes(want) || tidy(a.id).includes(want));
        if (!want || !hit) return `Not done: no "${value}" on the television. It has: ${all.map(a => a.title).slice(0, 30).join(", ")}.`;
        await t.request("system.launcher/launch", { id: hit.id });
        return `Done: ${hit.title} is open.`;
      }
      default: {
        const vol = await t.request("audio/getVolume").catch(() => null);
        const app = await t.request("com.webos.applicationManager/getForegroundAppInfo").catch(() => null);
        const v = vol?.volumeStatus ?? vol;
        return `The television is on: volume ${v?.volume ?? "?"}${v?.muteStatus ?? v?.muted ? ", muted" : ""}, showing ${app?.appId ?? "?"}.`;
      }
    }
  });
}
