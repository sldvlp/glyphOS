// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Updates from the phone: MCUmgr's SMP over Bluetooth (what tools/ota.py does
 * on a computer). The image comes from a build's dfu_application.zip; only
 * the application core's image is sent (the network core checks Even's key).
 */

// ── CBOR, as much as SMP needs ───────────────────────────────────────────────

type CborValue = number | string | boolean | null | Uint8Array | CborValue[] | { [k: string]: CborValue };

export function cborEncode(v: CborValue): Uint8Array {
  const out: number[] = [];
  const head = (major: number, n: number) => {
    if (n < 24) out.push((major << 5) | n);
    else if (n < 256) out.push((major << 5) | 24, n);
    else if (n < 65536) out.push((major << 5) | 25, n >> 8, n & 255);
    else out.push((major << 5) | 26, (n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255);
  };
  const enc = (x: CborValue): void => {
    if (x === null) out.push(0xf6);
    else if (x === true) out.push(0xf5);
    else if (x === false) out.push(0xf4);
    else if (typeof x === "number") x >= 0 ? head(0, x) : head(1, -1 - x);
    else if (typeof x === "string") { const b = new TextEncoder().encode(x); head(3, b.length); out.push(...b); }
    else if (x instanceof Uint8Array) { head(2, x.length); for (const b of x) out.push(b); }
    else if (Array.isArray(x)) { head(4, x.length); x.forEach(enc); }
    else { const k = Object.keys(x); head(5, k.length); for (const key of k) { enc(key); enc(x[key]); } }
  };
  enc(v);
  return Uint8Array.from(out);
}

export function cborDecode(b: Uint8Array): any {
  let at = 0;
  const n = (info: number): number => {
    if (info < 24) return info;
    if (info === 24) return b[at++];
    if (info === 25) { const v = (b[at] << 8) | b[at + 1]; at += 2; return v; }
    if (info === 26) { const v = ((b[at] << 24) >>> 0) + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3]; at += 4; return v; }
    if (info === 27) { at += 4; const v = ((b[at] << 24) >>> 0) + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3]; at += 4; return v; }
    return -1; // indefinite
  };
  const dec = (): any => {
    const ib = b[at++], major = ib >> 5, info = ib & 31;
    if (major === 7) return info === 21 ? true : info === 20 ? false : null;
    if (major === 0) return n(info);
    if (major === 1) return -1 - n(info);
    if (major === 2 || major === 3) {
      const len = n(info), s = b.subarray(at, at + len);
      at += len;
      return major === 2 ? s.slice() : new TextDecoder().decode(s);
    }
    if (major === 4 || major === 5) {
      const len = n(info);
      const items: any[] = [], obj: Record<string, any> = {};
      for (let i = 0; len < 0 ? b[at] !== 0xff : i < len; i++) {
        if (major === 4) items.push(dec());
        else { const k = dec(); obj[String(k)] = dec(); }
      }
      if (len < 0) at++;
      return major === 4 ? items : obj;
    }
    if (major === 6) { n(info); return dec(); } // a tag: its value
    return null;
  };
  return b.length ? dec() : {};
}

// ── SMP ──────────────────────────────────────────────────────────────────────

export const SMP_SERVICE = "8d53dc1d-1db7-4cd3-868b-8a527460aa84";
export const SMP_CHAR = "da2e7828-fbce-4e01-ae9e-261174997c48";

export function smpPacket(op: number, group: number, seq: number, command: number, body: CborValue): Uint8Array {
  const payload = cborEncode(body);
  const p = new Uint8Array(8 + payload.length);
  p.set([op, 0, payload.length >> 8, payload.length & 255, group >> 8, group & 255, seq & 255, command]);
  p.set(payload, 8);
  return p;
}

/** SMP replies arrive in pieces: put them together. */
export class SmpReader {
  private buf = new Uint8Array(0);
  private waiting = new Map<number, (body: any) => void>();

  push(piece: Uint8Array): void {
    const b = new Uint8Array(this.buf.length + piece.length);
    b.set(this.buf);
    b.set(piece, this.buf.length);
    this.buf = b;
    while (this.buf.length >= 8) {
      const len = (this.buf[2] << 8) | this.buf[3];
      if (this.buf.length < 8 + len) break;
      const seq = this.buf[6];
      const body = cborDecode(this.buf.subarray(8, 8 + len));
      this.buf = this.buf.slice(8 + len);
      this.waiting.get(seq)?.(body);
      this.waiting.delete(seq);
    }
  }

  wait(seq: number, ms: number): Promise<any> {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.waiting.delete(seq); reject(new Error("no answer over SMP")); }, ms);
      this.waiting.set(seq, body => { clearTimeout(t); resolve(body); });
    });
  }
}

// ── the update file ──────────────────────────────────────────────────────────

/** The files of a .zip (stored or deflated). */
export async function unzip(zip: Uint8Array): Promise<Map<string, Uint8Array>> {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65557); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("not a zip file");
  const count = v.getUint16(eocd + 10, true);
  let at = v.getUint32(eocd + 16, true);
  const files = new Map<string, Uint8Array>();
  for (let k = 0; k < count; k++) {
    const method = v.getUint16(at + 10, true), size = v.getUint32(at + 20, true);
    const nameLen = v.getUint16(at + 28, true), extraLen = v.getUint16(at + 30, true), commentLen = v.getUint16(at + 32, true);
    const local = v.getUint32(at + 42, true);
    const name = new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLen));
    at += 46 + nameLen + extraLen + commentLen;
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const raw = zip.subarray(start, start + size);
    if (method === 0) files.set(name, raw.slice());
    else if (method === 8) {
      const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      files.set(name, new Uint8Array(await new Response(stream).arrayBuffer()));
    }
  }
  return files;
}

/** The application core's image from a dfu_application.zip (or a bare .bin), and its SHA-256 (the image's TLV). */
export async function appImage(file: Uint8Array, fileName: string): Promise<{ data: Uint8Array; hash: Uint8Array; name: string }> {
  let data = file, name = fileName;
  if (!fileName.toLowerCase().endsWith(".bin")) {
    const files = await unzip(file);
    const manifestName = [...files.keys()].find(n => n.endsWith("manifest.json") && !n.includes("__MACOSX"));
    if (!manifestName) throw new Error("no manifest.json: is it an update zip?");
    const base = manifestName.slice(0, -"manifest.json".length);
    const manifest = JSON.parse(new TextDecoder().decode(files.get(manifestName)));
    const entry = (manifest.files as any[]).find(f => Number(f.image_index ?? 0) === 0);
    if (!entry) throw new Error("no application image in it");
    name = entry.file;
    data = files.get(base + entry.file)!;
  }
  return { data, hash: imageHash(data), name };
}

function imageHash(img: Uint8Array): Uint8Array {
  const v = new DataView(img.buffer, img.byteOffset, img.byteLength);
  if (v.getUint32(0, true) !== 0x96f3b83d) throw new Error("not an MCUboot image");
  let at = v.getUint16(8, true) + v.getUint32(12, true);
  // Protected TLVs (0x6908) first, if any, then the others (0x6907).
  for (let area = 0; area < 2 && at + 4 <= img.length; area++) {
    const magic = v.getUint16(at, true), total = v.getUint16(at + 2, true);
    if (magic !== 0x6907 && magic !== 0x6908) break;
    let p = at + 4;
    while (p + 4 <= at + total) {
      const type = v.getUint16(p, true), len = v.getUint16(p + 2, true);
      if (type === 0x10) return img.slice(p + 4, p + 4 + len);
      p += 4 + len;
    }
    at += total;
  }
  throw new Error("the image has no SHA-256");
}
