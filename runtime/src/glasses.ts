// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * One pair of glasses and the apps running for it. Each pair gets its own copy
 * of every app (its own module instance), so two pairs at once (glyphsim and
 * the emulator) do not share a counter or count a tap twice.
 */
import type { App, Gesture } from "./api.ts";
import { L2, hello, language, tabs, time, type Link } from "./link.ts";
import { tr } from "./lang.ts";
import { minutes, timer } from "./timer.ts";
import { config } from "./config.ts";
import { Session } from "./session.ts";
import { makeUI } from "./ui.ts";
import { AdpcmDecoder } from "./audio.ts";
import { juno } from "./juno.ts";

const GESTURES: Record<number, Gesture> = { 1: "tap", 2: "double", 3: "hold", 4: "release" };
type Timers = Set<ReturnType<typeof setInterval>>;
/** The apps for a pair of glasses, in tab order. */
export type AppLoader = (glasses: string) => Promise<{ dir: string; app: App }[]>;

export class Glasses {
  private apps: { dir: string; app: App }[] = [];
  private tab = 0; // 0 Home (the glasses' own), 1.. the apps
  private running: { app: App; ui: ReturnType<typeof makeUI>; timers: Timers } | null = null;
  private version = 0;
  connected = false;
  private adpcm = new AdpcmDecoder();
  /** The tab on show when the timer rang (it goes back there once stopped). */
  private ringFrom: number | null = null;
  /** Where the head is (the glasses say when it changes): an app that cares hears it when it starts. */
  private headUp = false;
  /** The firmware's version, from its hello. */
  firmware = "";
  /** The tab on show (0 Home). */
  get currentTab(): number { return this.tab; }
  get appNames(): string[] { return this.apps.map(a => a.app.name); }
  /** The apps themselves (Juno reads what each adds: app.juno). */
  get modules(): App[] { return this.apps.map(a => a.app); }

  readonly name: string;
  private readonly link: Link;
  private readonly loader: AppLoader;
  /** The Dashboard's lines, sent on connecting (dashboard.ts), and where apps' notifications go. */
  host: { messages(): Uint8Array[]; notify(app: string, text: string, key?: string): void; forget?(key: string): void } | null = null;
  constructor(name: string, link: Link, loader: AppLoader) {
    this.name = name;
    this.link = link;
    this.loader = loader;
    juno.attach(this);
    // The timer: its countdown small at the top of every screen (the glasses count it themselves).
    // Rung: it blinks there, the screen comes on, and the Dashboard says so.
    // Rung: the Timer comes on show, the whole screen saying so, until a tap stops it; then back
    // to what was on show.
    timer.on(() => {
      this.badge();
      if (this.ringFrom !== null && !timer.state.done) {
        const back = this.ringFrom;
        this.ringFrom = null;
        if (this.connected && this.apps[this.tab - 1]?.app.name === "Timer" && back !== this.tab) {
          this.link.send(Uint8Array.from([L2.SELECT, back, 1]));
        }
      }
    });
    timer.ringers.add(label => {
      this.host?.notify("Timer", `Time's up${label ? `: ${label}` : ""}`);
      this.badge();
      // Juno says it (there is no Timer app any more: Juno keeps the time), the badge blinking.
      const l = (config().ai.me || "it") as "it";
      const said: Record<string, string> = { it: "Tempo scaduto", en: "Time's up", es: "Se acabó el tiempo", fr: "Temps écoulé", de: "Die Zeit ist um", pt: "O tempo acabou" };
      juno.notice(`${said[l] ?? said.en}${label ? `: ${label}` : ""} (${minutes(timer.state.total)}).`);
      setTimeout(() => { if (timer.state.done) timer.reset(); }, 30_000);
      setTimeout(() => { if (timer.state.done) this.badge(true); }, 60_000);
    });
  }

  /** A message for these glasses, if they are connected (the Dashboard's updates). */
  send(msg: Uint8Array): void {
    if (this.connected) this.link.send(msg);
  }

  log(text: string): void {
    console.log(`[${this.name}] ${text}`);
    this.onLog?.(text);
  }
  onLog: ((text: string) => void) | null = null;

  /** (Re)loads the apps: on a computer a fresh module instance for these glasses (node-apps.ts). */
  async load(): Promise<string[]> {
    // Juno is not a tab: it is over everything (the right bar held, anywhere).
    // The apps with a page first; those without (the Navigator: Juno opens it) after them.
    const all = (await this.loader(this.name)).filter(a => a.app.name !== "Assistant");
    this.apps = [...all.filter(a => a.app.page !== false), ...all.filter(a => a.app.page === false)];
    return this.apps.map(a => a.app.name);
  }

  /** The link came up: say hello, the tabs, the time. The glasses answer with the tab on show. */
  hello(): void {
    this.connected = true;
    this.link.send(hello());
    this.link.send(language());
    this.link.send(tabs(this.apps.map(a => tr(a.app.name)), this.apps.filter(a => a.app.page !== false).length));
    this.link.send(time());
    // Juno's panel and microphone as they are here (the app restarted: nothing listening), not as
    // the glasses kept them ("Ti ascolto" stayed on the lenses after the app had closed).
    this.link.send(Uint8Array.of(L2.MIC, 0));
    this.link.send(Uint8Array.of(L2.JUNO, 0, 0, 0, 0));
    for (const m of this.host?.messages() ?? []) this.link.send(m);
    if (timer.state.running || timer.state.left < timer.state.total) this.badge();
  }

  lost(): void {
    this.connected = false;
    this.stop();
  }

  /** After the apps were reloaded: the new tabs, and the app on show again. */
  async reloaded(): Promise<void> {
    if (!this.connected) return;
    this.link.send(tabs(this.apps.map(a => tr(a.app.name)), this.apps.filter(a => a.app.page !== false).length));
    if (this.tab > 0) await this.start(this.tab);
  }

  /** The language changed (the phone's settings): the glasses' own screens, the apps' names, the app on show. */
  async languageChanged(): Promise<void> {
    if (!this.connected) return;
    this.link.send(language());
    this.link.send(tabs(this.apps.map(a => tr(a.app.name)), this.apps.filter(a => a.app.page !== false).length));
    if (this.tab > 0) await this.start(this.tab);
  }

  tick(): void {
    // The language again with the time (once a minute): a lens that missed it at hello follows.
    if (this.connected) { this.link.send(language()); this.link.send(time()); }
  }

  private stop(): void {
    if (!this.running) return;
    if (this.running.app.talks) this.link.send(Uint8Array.from([L2.MIC, 0]));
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
    this.link.send(Uint8Array.from([L2.BEGIN, t, entry.app.talks ? 1 : 0]));
    const session = new Session({ send: async m => this.link.send(m) });
    const timers: Timers = new Set();
    const ui = makeUI(session, timers, text => this.host?.notify(entry.app.name, text), {
      listen: on => this.link.send(Uint8Array.from([L2.MIC, on ? 1 : 0])),
      open: name => this.open(name),
      apps: () => this.appNames,
    });
    this.running = { app: entry.app, ui, timers };
    this.log(`tab ${t}: ${entry.app.name}`);
    try { await entry.app.start(ui); } catch (e) { console.error(`${entry.app.name}: ${(e as Error).stack}`); }
    try { entry.app.head?.(this.headUp, ui); } catch (e) { console.error(e); }
  }

  /** The timer's badge on the glasses: counting, paused, rung (blinking), or none (`clear`). */
  badge(clear = false): void {
    if (!this.connected) return;
    const t = timer.state;
    const secs = clear || t.done ? 0 : t.left < t.total || t.running ? Math.ceil(t.left / 1000) : 0;
    // Rung with the Timer on show (the whole screen says it): no badge over it.
    const mode = clear || (t.done && this.ringFrom !== null) ? 0 : t.done ? 2 : t.running ? 1 : 0;
    this.link.send(Uint8Array.of(L2.BADGE, secs & 255, (secs >> 8) & 255, (secs >> 16) & 255, secs >>> 24, mode));
  }

  /** Puts an app on show on the glasses, by its name. */
  audioCount(): { received: number; lost: number } { return { received: this.adpcm.received, lost: this.adpcm.lost }; }
  audioReset(): void { this.adpcm.reset(); }

  open(name: string, wake = false): void {
    if (/^(dashboard|home)$/i.test(name)) {
      if (this.connected) this.link.send(Uint8Array.from([L2.SELECT, 0, wake ? 1 : 0]));
      return;
    }
    const k = this.apps.findIndex(a => a.app.name.toLowerCase() === name.toLowerCase());
    if (k >= 0 && this.connected) this.link.send(Uint8Array.from([L2.SELECT, k + 1, wake ? 1 : 0]));
  }

  /** Sound from the microphone (or, in the simulator, made up: POST /say): Juno's when it listens, else the open app's. */
  heard(pcm: Int16Array): void {
    const r = this.running;
    if (juno.audio(pcm)) return;
    if (r?.app.audio) {
      try { r.app.audio(pcm, r.ui); } catch (e) { console.error(e); }
    }
  }

  /** One link v2 message from the glasses. */
  async received(msg: Uint8Array): Promise<void> {
    switch (msg[0]) {
      case L2.HELLO_GLASSES: {
        const v = new DataView(msg.buffer, msg.byteOffset, msg.byteLength);
        this.firmware = new TextDecoder().decode(msg.subarray(7));
        this.log(`glyphOS ${this.firmware}, ${msg[2] ? "right" : "left"} lens, ${v.getUint16(3, true)}x${v.getUint16(5, true)}`);
        break;
      }
      case L2.TAB:
        await this.start(msg[1]);
        break;
      case L2.INPUT: {
        if (msg[1] >= 6 && msg[1] <= 9) { juno.input(msg[1], this); break; }
        if (msg[1] === 10) { juno.refuse(); break; } // the left bar held while a call rang
        const g = GESTURES[msg[1]];
        const r = this.running;
        if (g && r?.app.input) {
          try { await r.app.input(g, r.ui); } catch (e) { console.error(e); }
        }
        break;
      }
      case L2.AUDIO: {
        const pcm = this.adpcm.decode(msg);
        if (pcm) this.heard(pcm);
        break;
      }
      case L2.NOTIFY: {
        // An iPhone notification the glasses read (ANCS): to the Dashboard, for both lenses.
        const parts: string[] = [];
        let at = 1;
        for (let k = 0; k < 3 && at < msg.length; k++) {
          const n = msg[at++];
          parts.push(new TextDecoder().decode(msg.subarray(at, at + n)));
          at += n;
        }
        const [app, title, text] = parts;
        // Newer glasses add its iPhone id (to drop it when it is cleared there) and whether it was
        // already there when they connected.
        const key = at + 4 <= msg.length ? `ios:${new DataView(msg.buffer, msg.byteOffset + at, 4).getUint32(0, true)}` : undefined;
        if (app) this.host?.notify(app, title && text ? `${title}: ${text}` : title || text || "", key);
        // One that just came in (not those already there on connecting): read out on the lenses,
        // the screen lit for it. A call: who, for as long as it rings.
        const uid = key ? Number(key.slice(4)) : -1;
        const old = at + 4 < msg.length ? !!msg[at + 4] : false;
        const category = at + 5 < msg.length ? msg[at + 5] : 0;
        if (app && !old && uid >= 0) {
          if (category === 1) juno.ringing(uid, title || text || app);
          else juno.announce(title ? `${app} · ${title}` : app, text || title || "");
        }
        break;
      }
      case L2.NOTIFY_GONE: {
        if (msg.length >= 5) {
          const uid = new DataView(msg.buffer, msg.byteOffset + 1, 4).getUint32(0, true);
          this.host?.forget?.(`ios:${uid}`);
          juno.gone(uid);
        }
        break;
      }
      case L2.HEAD: {
        this.log(`head ${msg[1] ? "up" : "down"}`);
        this.headUp = !!msg[1];
        const r = this.running;
        if (r?.app.head) { try { r.app.head(!!msg[1], r.ui); } catch (e) { console.error(e); } }
        break;
      }
    }
  }
}
