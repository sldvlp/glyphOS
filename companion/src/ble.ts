// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The glasses over Bluetooth, from the phone: both arms, the glyphOS link on
 * each (Nordic UART service, firmware/src/link.c), cut into writes and paced
 * as tools/glasses.py does it: at most WINDOW messages on their way to an arm,
 * each answered by the arm ([0xA7][seq][status]) once it has it.
 *
 * Both arms get every message (each draws its own lens); the right arm speaks
 * for the pair (taps, the tab, the head: [0xA8][message]).
 */
import { BleClient, type ScanResult } from "@capacitor-community/bluetooth-le";
import { LINK_EVENT, LINK_MAGIC, pieces, splitUploads, type Link } from "../../runtime/src/link.ts";
import { SMP_CHAR, SMP_SERVICE, SmpReader, smpPacket } from "./smp.ts";

const NUS = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
const NUS_RX = "6e400002-b5a3-f393-e0a9-e50e24dcca9e"; // to the glasses
const NUS_TX = "6e400003-b5a3-f393-e0a9-e50e24dcca9e"; // from the glasses
const WINDOW = 6;
const ACK_WAIT_MS = 2000;

export type Side = "L" | "R";

export class Arm {
  readonly side: Side;
  readonly id: string;
  name: string;
  connected = false;
  private seq = { n: 0 };
  private write = 20;
  private inFlight = 0;
  private waiters: (() => void)[] = [];
  private queue: Promise<void> = Promise.resolve();
  refused = 0;
  sent = 0;
  private smpReader = new SmpReader();
  private smpSeq = 0;
  private smpReady = false;
  /** Every message the arm sends ([0xA8] stripped). */
  onMessage: ((msg: Uint8Array) => void) | null = null;
  onStatus: ((why: string) => void) | null = null;

  constructor(side: Side, id: string, name: string) {
    this.side = side;
    this.id = id;
    this.name = name;
  }

  async connect(lost: (arm: Arm) => void): Promise<void> {
    await BleClient.connect(this.id, () => {
      this.connected = false;
      this.release(this.inFlight);
      lost(this);
    }, { timeout: 20000 });
    try {
      this.write = Math.max(20, (await BleClient.getMtu(this.id)) - 3);
    } catch {
      this.write = 20;
    }
    await BleClient.startNotifications(this.id, NUS, NUS_TX, v => this.notified(v));
    this.connected = true;
  }

  /** One SMP request (updates: op 2 write, 0 read); its answer's CBOR map. */
  async smp(op: number, group: number, command: number, body: any, timeoutMs = 8000): Promise<any> {
    if (!this.smpReady) {
      await BleClient.startNotifications(this.id, SMP_SERVICE, SMP_CHAR, v =>
        this.smpReader.push(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)));
      this.smpReady = true;
    }
    const seq = (this.smpSeq = (this.smpSeq + 1) & 255);
    const packet = smpPacket(op, group, seq, command, body);
    const answer = this.smpReader.wait(seq, timeoutMs);
    for (let at = 0; at < packet.length; at += this.write) {
      const piece = packet.subarray(at, at + this.write);
      await BleClient.writeWithoutResponse(this.id, SMP_SERVICE, SMP_CHAR, new DataView(piece.buffer, piece.byteOffset, piece.byteLength));
    }
    const r = await answer;
    if (r && typeof r.rc === "number" && r.rc !== 0) throw new Error(`SMP error ${r.rc}`);
    return r;
  }

  async disconnect(): Promise<void> {
    this.connected = false;
    try { await BleClient.disconnect(this.id); } catch { /* gone already */ }
  }

  private notified(v: DataView): void {
    const b = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    if (b[0] === LINK_EVENT && b.length > 1) {
      this.onMessage?.(b.slice(1));
    } else if (b[0] === LINK_MAGIC && b.length >= 3) {
      this.release(1);
      if (b[2]) {
        this.refused++;
        this.onStatus?.({ 1: "refused", 2: "too long", 3: "out of order" }[b[2]] ?? `status ${b[2]}`);
      }
    }
  }

  private release(n: number): void {
    for (; n > 0 && this.inFlight > 0; n--) {
      this.inFlight--;
      this.waiters.shift()?.();
    }
  }

  private async slot(): Promise<void> {
    if (this.inFlight < WINDOW) {
      this.inFlight++;
      return;
    }
    const got = await Promise.race([
      new Promise<boolean>(r => this.waiters.push(() => r(true))),
      new Promise<boolean>(r => setTimeout(() => r(false), ACK_WAIT_MS)),
    ]);
    if (!got) this.inFlight = 0; // answers lost: start over rather than stall
    this.inFlight++;
  }

  /** One link message, in order with the others. */
  send(msg: Uint8Array): Promise<void> {
    const run = async () => {
      if (!this.connected) return;
      await this.slot();
      this.sent++;
      for (const p of pieces(msg, this.write, this.seq)) {
        await BleClient.writeWithoutResponse(this.id, NUS, NUS_RX, new DataView(p.buffer, p.byteOffset, p.byteLength));
      }
    };
    this.queue = this.queue.then(run, run);
    return this.queue;
  }

  /** Sends `msg` and waits for the arm's message starting with `want`. */
  ask(msg: Uint8Array, want: number, timeoutMs = 4000): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      const before = this.onMessage;
      const t = setTimeout(() => {
        this.onMessage = before;
        reject(new Error(`no answer from the ${this.side === "R" ? "right" : "left"} arm`));
      }, timeoutMs);
      this.onMessage = m => {
        before?.(m);
        if (m[0] === want) {
          clearTimeout(t);
          this.onMessage = before;
          resolve(m);
        }
      };
      this.send(msg).catch(reject);
    });
  }
}

/** Both arms as one Link (link.ts): what the runtime's Glasses sends goes to both. */
export class Pair implements Link {
  arms: Partial<Record<Side, Arm>> = {};
  /** From the right arm: what the runtime's Glasses gets. */
  onMessage: ((msg: Uint8Array) => void) | null = null;
  onChange: (() => void) | null = null;
  onLog: ((s: string) => void) | null = null;
  /** Each message as the glasses get it (the app's own lens draws them too). */
  onSent: ((msg: Uint8Array) => void) | null = null;
  private scanning = false;

  get ready(): boolean {
    return !!this.arms.R?.connected;
  }

  send(msg: Uint8Array): void {
    for (const m of splitUploads(msg)) {
      try { this.onSent?.(m); } catch { /* the lens */ }
      for (const arm of Object.values(this.arms)) {
        if (arm?.connected) arm.send(m).catch(e => this.onLog?.(`[${arm.side}] ${(e as Error).message}`));
      }
    }
  }

  async init(): Promise<void> {
    await BleClient.initialize({ androidNeverForLocation: true });
  }

  /**
   * Finds both arms ("glyphOS L ...", "glyphOS R ..."), up to `seconds`. By the link's service,
   * not by name: iOS can show a name it remembers (the glasses' old one) instead of the one
   * they advertise. Arms the phone holds already (paired for notifications) are not
   * advertising: they are asked for too.
   */
  async find(seconds = 8): Promise<void> {
    if (this.scanning) return;
    this.scanning = true;
    const found: Partial<Record<Side, ScanResult>> = {};
    const sideOf = (name: string): Side | null =>
      (/^glyphOS ([LR])\b/.exec(name) ?? /_([LR])_/.exec(name) ?? /\b([LR])$/.exec(name))?.[1] as Side ?? null;
    const take = (r: ScanResult, how: string) => {
      const name = r.localName || r.device.name || "";
      const side = sideOf(name) ?? sideOf(r.device.name ?? "");
      if (!side) {
        this.onLog?.(`${how}: ${name || r.device.deviceId} (which arm?)`);
        return;
      }
      if (!found[side]) {
        found[side] = r;
        this.onLog?.(`${how}: ${name}`);
      }
    };
    try {
      try {
        for (const d of await BleClient.getConnectedDevices([NUS])) take({ device: d, localName: d.name } as ScanResult, "already with the phone");
      } catch { /* not on this platform */ }
      this.onLog?.("looking for the glasses...");
      await BleClient.requestLEScan({ services: [NUS], allowDuplicates: false }, r => take(r, "found"));
      const until = Date.now() + seconds * 1000;
      while (Date.now() < until && !(found.L && found.R)) await new Promise(r => setTimeout(r, 200));
    } finally {
      await BleClient.stopLEScan().catch(() => {});
      this.scanning = false;
    }
    if (!found.L && !found.R) this.onLog?.("no glasses: out of the case? still connected to the Mac (scripts/apps.sh)?");
    for (const side of ["R", "L"] as Side[]) {
      const r = found[side];
      if (!r || this.arms[side]?.connected) continue;
      const arm = new Arm(side, r.device.deviceId, r.localName ?? r.device.name ?? side);
      arm.onStatus = why => this.onLog?.(`[${side}] a message was ${why}`);
      if (side === "R") arm.onMessage = m => this.onMessage?.(m);
      try {
        await arm.connect(a => {
          this.onLog?.(`${a.name}: disconnected`);
          this.onChange?.();
        });
        this.arms[side] = arm;
        this.onLog?.(`connected to ${arm.name}`);
      } catch (e) {
        this.onLog?.(`${arm.name}: ${(e as Error).message}`);
      }
    }
    this.onChange?.();
  }

  async disconnect(): Promise<void> {
    for (const arm of Object.values(this.arms)) await arm?.disconnect();
    this.arms = {};
    this.onChange?.();
  }
}
