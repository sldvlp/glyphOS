// SPDX-License-Identifier: GPL-3.0-or-later
/** On a computer: notifications for the Dashboard over HTTP. POST /notify {"app", "text"} (or ?app=&text=), GET /notifications, POST /clear. */
import { createServer } from "node:http";
import type { Dashboard } from "./dashboard.ts";

export function listenNotify(dashboard: Dashboard, port = 8343): void {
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
        return done(200, { ok: true });
      }
      if (req.method === "POST" && url.pathname === "/clear") {
        dashboard.clearNotifications();
        return done(200, { ok: true });
      }
      if (url.pathname === "/notifications") return done(200, dashboard.notifications());
      done(404, { error: "POST /notify, GET /notifications, POST /clear" });
    });
  }).on("error", e => log(`port ${port}: ${e.message}`))
    .listen(port, "127.0.0.1", () => log(`notifications: POST http://127.0.0.1:${port}/notify`));
}
