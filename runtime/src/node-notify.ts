// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * On a computer: notifications for the Dashboard over HTTP. POST /notify {"app", "text"} (or
 * ?app=&text=), GET /notifications, POST /clear. And POST /open?app=Name: that app up on the
 * glasses, as the phone's tile does (the simulator has no phone: tools/demo.py films with it).
 *
 * And what a simulator lacks, by hand:
 *   POST /ask?text=…            a question to Juno, as typed in the phone's chat
 *   POST /say?text=…&lang=en    the open app hears this (Captions, Translate, the Teleprompter)
 *   POST /gps?lat=…&lon=…&speed=…&heading=…   the user is here (the Navigator)
 *   POST /call?from=…           a call rings (POST /call?end=1: it stops)
 * A notification posted here is also read out on the lenses, as one from the phone is.
 */
import { createServer } from "node:http";
import { hearNext } from "./ai.ts";
import type { Dashboard } from "./dashboard.ts";
import { assistantLink } from "./intent.ts";
import { juno } from "./juno.ts";
import { gpsFix } from "./node-platform.ts";

/** Half a second of "voice" and half of silence, 16 kHz: enough for an app's ear to take it as something said. */
function utterance(): Int16Array[] {
  const out: Int16Array[] = [];
  for (let i = 0; i < 80; i++) { // half a second of voice, a second of quiet: past any pause an app waits for
    const p = new Int16Array(320);
    if (i < 28) for (let k = 0; k < p.length; k++) p[k] = Math.round(9000 * Math.sin((i * 320 + k) / 11) * (0.6 + 0.4 * Math.sin(k / 40)));
    out.push(p);
  }
  return out;
}

export function listenNotify(dashboard: Dashboard, port = 8343, open?: (app: string) => void, hear?: (pcm: Int16Array) => void): void {
  const log = (s: string) => console.log(`[dashboard] ${s}`);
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
        dashboard.notify(String(app), String(text));
        juno.announce(String(app), String(text)); // and on the lenses, as the phone's are
        return done(200, { ok: true });
      }
      if (req.method === "POST" && url.pathname === "/call") {
        if (url.searchParams.has("end")) juno.gone(1);
        else juno.ringing(1, url.searchParams.get("from") ?? "Unknown");
        return done(200, { ok: true });
      }
      if (req.method === "POST" && url.pathname === "/clear") {
        dashboard.clearNotifications();
        return done(200, { ok: true });
      }
      if (req.method === "POST" && url.pathname === "/open" && open) {
        open(url.searchParams.get("app") ?? "");
        return done(200, { ok: true });
      }
      if (req.method === "POST" && url.pathname === "/ask") {
        const text = url.searchParams.get("text") ?? body;
        if (!text || !assistantLink.ask) return done(400, { error: "no text, or Juno is not up yet" });
        assistantLink.ask(text);
        return done(200, { ok: true });
      }
      if (req.method === "POST" && url.pathname === "/say" && hear) {
        const text = url.searchParams.get("text") ?? body;
        if (!text) return done(400, { error: "no text" });
        hearNext(text, url.searchParams.get("lang") ?? undefined);
        for (const p of utterance()) hear(p);
        return done(200, { ok: true });
      }
      if (req.method === "POST" && url.pathname === "/gps") {
        const n = (k: string) => Number(url.searchParams.get(k));
        if (!Number.isFinite(n("lat")) || !Number.isFinite(n("lon"))) return done(400, { error: "lat and lon" });
        gpsFix({ latitude: n("lat"), longitude: n("lon"), speed: url.searchParams.has("speed") ? n("speed") : null, heading: url.searchParams.has("heading") ? n("heading") : null, accuracy: 5, at: Date.now() });
        return done(200, { ok: true });
      }
      if (url.pathname === "/notifications") return done(200, dashboard.notifications());
      done(404, { error: "POST /notify, /clear, /open?app=, /ask?text=, /say?text=, /gps?lat=&lon=, /call?from=; GET /notifications" });
    });
  }).on("error", e => log(`port ${port}: ${e.message}`))
    .listen(port, "127.0.0.1", () => log(`notifications: POST http://127.0.0.1:${port}/notify`));
}
