// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * One pair of glasses and the apps running for it. Each pair gets its own copy
 * of every app (its own module instance), so two pairs at once (glyphsim and
 * the emulator) do not share a counter or count a tap twice.
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { App, Gesture } from "./api.ts";
import { L2, hello, tabs, time, type Link } from "./link.ts";
import { Session } from "./session.ts";
import { makeUI } from "./ui.ts";

const GESTURES: Record<number, Gesture> = { 1: "tap", 2: "double" };
type Timers = Set<ReturnType<typeof setInterval>>;

export class Glasses {
  private apps: { dir: string; app: App }[] = [];
  private tab = 0; // 0 Home (the glasses' own), 1.. the apps
  private running: { app: App; ui: ReturnType<typeof makeUI>; timers: Timers } | null = null;
  private version = 0;
  connected = false;

  readonly name: string;
  private readonly link: Link;
  private readonly appsDir: string;
  /** The Dashboard's lines, sent on connecting (dashboard.ts), and where apps' notifications go. */
  host: { messages(): Uint8Array[]; notify(app: string, text: string): void } | null = null;
  constructor(name: string, link: Link, appsDir: string) {
    this.name = name;
    this.link = link;
    this.appsDir = appsDir;
  }

  /** A message for these glasses, if they are connected (the Dashboard's updates). */
  send(msg: Uint8Array): void {
    if (this.connected) this.link.send(msg);
  }

  log(text: string): void {
    console.log(`[${this.name}] ${text}`);
  }

  /** (Re)loads every app in apps/: a fresh module instance for these glasses. */
  async load(): Promise<string[]> {
    const found: { dir: string; app: App }[] = [];
    const v = ++this.version;
    for (const dir of readdirSync(this.appsDir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort()) {
      const file = join(this.appsDir, dir, "app.ts");
      if (!existsSync(file)) continue;
      try {
        const mod = await import(`${pathToFileURL(file).href}?glasses=${encodeURIComponent(this.name)}&v=${v}.${Date.now()}`);
        const app = mod.default as App;
        if (!app?.name || typeof app.start !== "function") throw new Error("the default export is not an App");
        found.push({ dir, app });
      } catch (e) {
        console.error(`apps/${dir}: ${(e as Error).message}`);
      }
    }
    this.apps = found;
    return found.map(a => a.app.name);
  }

  /** The link came up: say hello, the tabs, the time. The glasses answer with the tab on show. */
  hello(): void {
    this.connected = true;
    this.link.send(hello());
    this.link.send(tabs(this.apps.map(a => a.app.name)));
    this.link.send(time());
    for (const m of this.host?.messages() ?? []) this.link.send(m);
  }

  lost(): void {
    this.connected = false;
    this.stop();
  }

  /** After the apps were reloaded: the new tabs, and the app on show again. */
  async reloaded(): Promise<void> {
    if (!this.connected) return;
    this.link.send(tabs(this.apps.map(a => a.app.name)));
    if (this.tab > 0) await this.start(this.tab);
  }

  tick(): void {
    if (this.connected) this.link.send(time());
  }

  private stop(): void {
    if (!this.running) return;
    for (const t of this.running.timers) clearInterval(t);
    try { this.running.app.stop?.(); } catch (e) { console.error(e); }
    this.running = null;
  }

  private async start(t: number): Promise<void> {
    this.stop();
    this.tab = t;
    const entry = this.apps[t - 1];
    if (!entry) return;
    // Both arms drop what the last app left (L2_BEGIN, in the same stream as what follows):
    // a fresh session knows they hold nothing.
    this.link.send(Uint8Array.from([L2.BEGIN, t]));
    const session = new Session({ send: async m => this.link.send(m) });
    const timers: Timers = new Set();
    const ui = makeUI(session, timers, text => this.host?.notify(entry.app.name, text));
    this.running = { app: entry.app, ui, timers };
    this.log(`tab ${t}: ${entry.app.name}`);
    try { await entry.app.start(ui); } catch (e) { console.error(`${entry.app.name}: ${(e as Error).stack}`); }
  }

  /** One link v2 message from the glasses. */
  async received(msg: Uint8Array): Promise<void> {
    switch (msg[0]) {
      case L2.HELLO_GLASSES: {
        const b = Buffer.from(msg);
        this.log(`glyphOS ${b.subarray(7).toString("utf8")}, ${msg[2] ? "right" : "left"} lens, ${b.readUInt16LE(3)}x${b.readUInt16LE(5)}`);
        break;
      }
      case L2.TAB:
        await this.start(msg[1]);
        break;
      case L2.INPUT: {
        const g = GESTURES[msg[1]];
        const r = this.running;
        if (g && r?.app.input) {
          try { await r.app.input(g, r.ui); } catch (e) { console.error(e); }
        }
        break;
      }
      case L2.HEAD:
        this.log(`head ${msg[1] ? "up" : "down"}`);
        break;
    }
  }
}
