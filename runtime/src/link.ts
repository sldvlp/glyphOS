// SPDX-License-Identifier: GPL-3.0-or-later
/** Link v2 (shell/link_v2.h): the messages, and how they are cut for Bluetooth (firmware/src/link.h). */

import { langCode } from "./lang.ts";
import { latin1 } from "./ui.ts";

export const L2 = {
  HELLO: 0x01, TABS: 0x02, TIME: 0x03, SELECT: 0x04, BEGIN: 0x06, BRIGHTNESS: 0x07, MIC: 0x08, ANCS: 0x09, MIRROR: 0x0a, BADGE: 0x0b, LANG: 0x0c, JUNO: 0x0d, JUNO_DRAW: 0x0e, WAIT: 0x0f, PEEK: 0x33, NOTIFY_ACT: 0x34, CALL: 0x35,
  HELLO_GLASSES: 0x81, TAB: 0x82, INPUT: 0x83, HEAD: 0x84, AUDIO: 0x85, NOTIFY: 0x86, FRAME: 0x87, VIEW: 0x88, NOTIFY_GONE: 0x89,
} as const;

/** One pair of glasses, as the runtime sees it: messages go out, messages come in. */
export interface Link {
  /** Sends one link v2 message. Messages go out in the order they were given. */
  send(message: Uint8Array): void;
}

export function hello(): Uint8Array {
  return Uint8Array.from([L2.HELLO, 1]);
}

/** The glasses' own screens in the settings' language (lang.ts). */
export function language(): Uint8Array {
  return Uint8Array.from([L2.LANG, langCode()]);
}

/** The apps' names; the first `pages` have a page among the glasses' pages (the rest open by Juno). */
export function tabs(names: string[], pages = names.length): Uint8Array {
  const parts: number[] = [L2.TABS, names.length];
  for (const n of names) {
    const name = latin1(n).slice(0, 20); // one byte a letter, as the glasses' fonts read it
    parts.push(name.length, ...name);
  }
  parts.push(Math.min(pages, names.length));
  return Uint8Array.from(parts);
}

export function time(): Uint8Array {
  const now = new Date();
  const local = Math.floor(now.getTime() / 1000) - now.getTimezoneOffset() * 60;
  return Uint8Array.from([L2.TIME, local & 255, (local >>> 8) & 255, (local >>> 16) & 255, (local >>> 24) & 255]);
}

// ── Bluetooth ────────────────────────────────────────────────────────────────

/** The firmware takes messages of at most 2048 bytes (link.h); uploads are cut below that. */
export const BLE_MAX_MESSAGE = 1900;
const UPLOAD = 21;
const UPLOAD_HEAD = 13; // [21][count16][id16][total32][offset16][size16]

/**
 * An upload (21) longer than `max` bytes, as several uploads that each fit:
 * its resources apart, and a resource longer than that in consecutive pieces
 * (the glasses put them together, gx_apply). Other messages as they are.
 */
export function splitUploads(msg: Uint8Array, max = BLE_MAX_MESSAGE): Uint8Array[] {
  if (msg.length <= max || (msg[0] & 127) !== UPLOAD) return [msg];
  const view = new DataView(msg.buffer, msg.byteOffset, msg.byteLength);
  const count = view.getUint16(1, true);
  const entries: { id: number; total: number; offset: number; bytes: Uint8Array }[] = [];
  let at = 3;
  for (let i = 0; i < count; i++) {
    if (at + 10 > msg.length) return [msg];
    const id = view.getUint16(at, true), total = view.getUint32(at + 2, true);
    const offset = view.getUint16(at + 6, true), size = view.getUint16(at + 8, true);
    if (at + 10 + size > msg.length) return [msg];
    entries.push({ id, total, offset, bytes: msg.subarray(at + 10, at + 10 + size) });
    at += 10 + size;
  }
  const out: Uint8Array[] = [];
  let batch: Uint8Array[] = [], batchLen = 3;
  const flush = () => {
    if (!batch.length) return;
    const m = new Uint8Array(batchLen);
    m[0] = msg[0];
    new DataView(m.buffer).setUint16(1, batch.length, true);
    let p = 3;
    for (const e of batch) { m.set(e, p); p += e.length; }
    out.push(m);
    batch = [];
    batchLen = 3;
  };
  const piece = max - 3 - 10;
  for (const e of entries) {
    for (let off = 0; off < e.bytes.length || off === 0; off += piece) {
      const chunk = e.bytes.subarray(off, off + piece);
      const entry = new Uint8Array(10 + chunk.length);
      const v = new DataView(entry.buffer);
      v.setUint16(0, e.id, true);
      v.setUint32(2, e.total, true);
      v.setUint16(6, e.offset + off, true);
      v.setUint16(8, chunk.length, true);
      entry.set(chunk, 10);
      if (batchLen + entry.length > max) flush();
      batch.push(entry);
      batchLen += entry.length;
      if (off + piece >= e.bytes.length) break;
    }
  }
  flush();
  return out;
}

export const LINK_MAGIC = 0xa7, LINK_EVENT = 0xa8;

/** One message as Bluetooth writes: [0xA7][seq][flags: 1 first, 2 last][piece], each at most `write` bytes. */
export function pieces(msg: Uint8Array, write: number, seq: { n: number }): Uint8Array[] {
  const room = Math.max(1, write - 3), out: Uint8Array[] = [];
  for (let at = 0; at < msg.length || at === 0; at += room) {
    const piece = msg.subarray(at, at + room);
    const flags = (at === 0 ? 1 : 0) | (at + room >= msg.length ? 2 : 0);
    out.push(Uint8Array.from([LINK_MAGIC, seq.n & 255, flags, ...piece]));
    seq.n = (seq.n + 1) & 255;
    if (at + room >= msg.length) break;
  }
  return out;
}
