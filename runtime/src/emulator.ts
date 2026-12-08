// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The emulator's glasses (scripts/sim.sh, Renode): the real firmware, reached
 * the way a phone reaches real glasses. Each emulated arm has a virtual phone,
 * a Bluetooth central that finds the Nordic UART Service, where the glyphOS
 * link lives (firmware/src/radio.c). This sends link v2 messages through those
 * phones and reads what the glasses notify back from their log:
 *
 *   POST /api/phone {lens, packet}     one Bluetooth write, [0xA7][seq][flags][piece]
 *   GET  /api/uart?phone=..            the phones' lines, "rx A8 82 01" a notification
 *   GET  /api/lens                     each phone's link: connected, MTU, notifications on
 *
 * Both arms get every message, as a phone connected to both does; the right
 * arm answers for the pair. The emulator runs slower than real time, so what
 * it shows lags what glyphsim shows.
 */
import type { Glasses } from "./glasses.ts";
import { LINK_EVENT, LINK_MAGIC, pieces, splitUploads, type Link } from "./link.ts";

type Lens = "master" | "slave";
const LENSES: Lens[] = ["master", "slave"];
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export class EmulatorLink implements Link {
  glasses!: Glasses;
  private ready: Record<Lens, number> = { master: 0, slave: 0 }; // the ATT MTU once notifications are on, else 0
  private queue: Uint8Array[] = [];
  private sending = false;
  private seq = { n: 0 };
  private cursor: Record<string, number> | null = null;
  private up = false;
  private said = "";

  private readonly base: string;
  constructor(base: string) {
    this.base = base;
  }

  send(msg: Uint8Array): void {
    if (!this.glasses.connected) return;
    for (const m of splitUploads(msg)) this.queue.push(m);
    void this.pump();
  }

  start(): void {
    void this.watchLinks();
    void this.watchLog();
  }

  private async api(path: string, body?: unknown): Promise<any> {
    const r = await fetch(this.base + path, body === undefined ? undefined : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error(j.error ?? `${r.status}`);
    return j;
  }

  private note(text: string): void {
    if (text !== this.said) this.glasses.log((this.said = text));
  }

  /** Every two seconds: is the emulator up, and is each arm's phone connected with notifications on? */
  private async watchLinks(): Promise<void> {
    for (;;) {
      try {
        const d = await this.api("/api/lens");
        if (!this.up) {
          this.up = true;
          this.glasses.log(`emulator at ${this.base}`);
        }
        let became = false;
        const words: string[] = [];
        for (const lens of LENSES) {
          const radio = d.lenses?.[lens]?.radio ?? {};
          const link = String(radio.phone_link ?? "");
          const mtu = /notifications on/.test(link) ? Number(/MTU (\d+)/.exec(link)?.[1] ?? 23) : 0;
          if (mtu && !this.ready[lens]) became = true;
          this.ready[lens] = mtu;
          words.push(`${lens === "master" ? "right" : "left"} arm: ${radio.phone_enabled === false ? "phone off" : link || "?"}`);
        }
        this.note(words.join("; "));
        if (became) this.glasses.hello(); // an arm (re)connected: tabs, time, then the tab on show
        else if (!this.ready.master && !this.ready.slave && this.glasses.connected) this.glasses.lost();
      } catch {
        if (this.up) {
          this.up = false;
          this.ready = { master: 0, slave: 0 };
          this.glasses.lost();
          this.glasses.log("emulator gone; waiting for it");
        }
      }
      await sleep(2000);
    }
  }

  /** The phones' log: what the glasses notify. */
  private async watchLog(): Promise<void> {
    for (;;) {
      try {
        const q = this.cursor ? "?" + Object.entries(this.cursor).map(([k, v]) => `${k}=${v}`).join("&") : "";
        const d = await this.api("/api/uart" + q);
        const first = this.cursor === null;
        this.cursor = d.cursor;
        if (!first) {
          for (const name of ["phone", "slave_phone"]) {
            for (const line of d.lines?.[name] ?? []) {
              const m = /\brx ((?:[0-9A-F]{2} ?)+)\s*$/i.exec(line);
              if (!m) continue;
              const bytes = Uint8Array.from(m[1].trim().split(/\s+/).map(h => parseInt(h, 16)));
              if (bytes[0] === LINK_EVENT && bytes.length > 1) {
                await this.glasses.received(bytes.subarray(1));
              } else if (bytes[0] === LINK_MAGIC && bytes.length >= 3 && bytes[2] !== 0) {
                const why = ["", "refused", "too long", "out of order"][bytes[2]] ?? `status ${bytes[2]}`;
                this.glasses.log(`${name === "phone" ? "right" : "left"} arm: a message was ${why}`);
              }
            }
          }
        }
      } catch {
        this.cursor = null;
        await sleep(1000);
      }
      await sleep(150);
    }
  }

  /** Sends the queue, write by write, to every arm whose phone is ready. */
  private async pump(): Promise<void> {
    if (this.sending) return;
    this.sending = true;
    try {
      while (this.queue.length) {
        const msg = this.queue.shift()!;
        const lenses = LENSES.filter(l => this.ready[l]);
        if (!lenses.length) {
          this.queue.length = 0;
          break;
        }
        const write = Math.min(...lenses.map(l => this.ready[l])) - 3;
        for (const p of pieces(msg, write, this.seq)) {
          for (const lens of lenses) await this.write(lens, p);
        }
      }
    } finally {
      this.sending = false;
    }
  }

  private async write(lens: Lens, packet: Uint8Array): Promise<void> {
    const hex = Buffer.from(packet).toString("hex").replace(/(..)/g, "$1 ").trim();
    for (let tries = 0; tries < 100; tries++) {
      try {
        await this.api("/api/phone", { lens, packet: hex });
        return;
      } catch (e) {
        const text = (e as Error).message;
        if (/too many packets|waiting/.test(text)) {
          await sleep(250); // the phone's queue is full: the emulated link is slower than this
          continue;
        }
        this.glasses.log(`${lens === "master" ? "right" : "left"} arm: ${text}`);
        return;
      }
    }
  }
}
