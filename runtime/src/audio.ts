// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The glasses' microphone on the host: IMA ADPCM back to 16-bit samples
 * (link v2's AUDIO, firmware/src/mic.c), WAV for the speech services, and a
 * simple voice detector to cut a running transcript into sentences.
 */
export const RATE = 16000;

const STEPS = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66,
  73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408,
  449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066,
  2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630,
  9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
];
const MOVE = [-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8];

export class AdpcmDecoder {
  private last = -1;
  /** Pieces (20 ms each) lost on the way, and received. */
  lost = 0;
  received = 0;
  /** A new listening: counts from zero, no gap with the last one. */
  reset(): void { this.last = -1; this.lost = 0; this.received = 0; }

  /** [0x85][seq][i16 predictor][u8 index][4-bit codes, low nibble first] -> samples. */
  decode(msg: Uint8Array): Int16Array | null {
    if (msg.length < 6) return null;
    const seq = msg[1];
    const gap = this.last >= 0 ? (seq - this.last - 1) & 255 : 0;
    this.lost += gap;
    this.received++;
    this.last = seq;
    let predictor = (msg[2] | (msg[3] << 8)) << 16 >> 16;
    let index = Math.min(88, msg[4]);
    // Pieces lost on the way: their time as silence (up to 0.5 s), so the words around keep their
    // place instead of running into each other.
    const fill = Math.min(gap, 25) * 320;
    const out = new Int16Array(fill + (msg.length - 5) * 2);
    let o = fill;
    for (let i = 5; i < msg.length; i++) {
      for (const code of [msg[i] & 15, msg[i] >> 4]) {
        const step = STEPS[index];
        let delta = step >> 3;
        if (code & 4) delta += step;
        if (code & 2) delta += step >> 1;
        if (code & 1) delta += step >> 2;
        predictor += code & 8 ? -delta : delta;
        predictor = Math.max(-32768, Math.min(32767, predictor));
        index = Math.max(0, Math.min(88, index + MOVE[code]));
        out[o++] = predictor;
      }
    }
    return out;
  }
}

/** The encoder, as the firmware has it (for tests and the simulator). */
export function adpcmEncode(pcm: Int16Array, seq: number, state = { predictor: 0, index: 0 }): Uint8Array {
  const out = new Uint8Array(5 + Math.ceil(pcm.length / 2));
  out[0] = 0x85;
  out[1] = seq & 255;
  out[2] = state.predictor & 255;
  out[3] = (state.predictor >> 8) & 255;
  out[4] = state.index;
  const one = (s: number) => {
    let step = STEPS[state.index], diff = s - state.predictor, code = 0;
    if (diff < 0) { code = 8; diff = -diff; }
    let delta = step >> 3;
    if (diff >= step) { code |= 4; diff -= step; delta += step; }
    step >>= 1;
    if (diff >= step) { code |= 2; diff -= step; delta += step; }
    step >>= 1;
    if (diff >= step) { code |= 1; delta += step; }
    state.predictor = Math.max(-32768, Math.min(32767, state.predictor + (code & 8 ? -delta : delta)));
    state.index = Math.max(0, Math.min(88, state.index + MOVE[code]));
    return code;
  };
  for (let i = 0; i < pcm.length; i += 2) out[5 + i / 2] = one(pcm[i]) | (one(pcm[i + 1] ?? 0) << 4);
  return out;
}

/** Samples as a WAV file (16-bit mono). */
export function wav(pcm: Int16Array, rate = RATE): Uint8Array {
  const out = new Uint8Array(44 + pcm.length * 2);
  const v = new DataView(out.buffer);
  const str = (at: number, s: string) => [...s].forEach((c, i) => (out[at + i] = c.charCodeAt(0)));
  str(0, "RIFF"); v.setUint32(4, 36 + pcm.length * 2, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, pcm[i], true);
  return out;
}

/** Loudness, 0..1 (RMS). */
export function level(pcm: Int16Array): number {
  let sum = 0;
  for (const s of pcm) sum += s * s;
  return Math.min(1, Math.sqrt(sum / Math.max(1, pcm.length)) / 8000);
}

/**
 * Sound into sentences: speech is kept until a pause (`pauseMs` of quiet) or
 * `maxMs`, then handed on. The threshold follows the room's noise.
 */
export class Segmenter {
  private parts: Int16Array[] = [];
  private length = 0;
  private quiet = 0;
  private voiced = 0;
  private floor = 0.01;
  private ready: (speech: Int16Array) => void;
  private pauseMs: number;
  private maxMs: number;
  constructor(ready: (speech: Int16Array) => void, pauseMs = 700, maxMs = 8000) {
    this.ready = ready;
    this.pauseMs = pauseMs;
    this.maxMs = maxMs;
  }

  push(pcm: Int16Array): number {
    const l = level(pcm);
    const ms = (pcm.length / RATE) * 1000;
    const speaking = l > Math.max(0.03, this.floor * 3);
    if (!speaking) this.floor = this.floor * 0.95 + l * 0.05;
    if (speaking) { this.voiced += ms; this.quiet = 0; } else this.quiet += ms;
    if (this.voiced > 0) { this.parts.push(pcm); this.length += pcm.length; }
    const lengthMs = (this.length / RATE) * 1000;
    if (this.voiced > 0 && (this.quiet >= this.pauseMs || lengthMs >= this.maxMs)) this.flush();
    return l;
  }

  /** What is being said now, not yet handed on (for a provisional line while it goes on). */
  current(): Int16Array | null {
    return this.voiced >= 600 ? concat(this.parts, this.length) : null;
  }

  flush(): void {
    if (this.voiced >= 250) this.ready(concat(this.parts, this.length));
    this.parts = [];
    this.length = 0;
    this.voiced = 0;
    this.quiet = 0;
  }
}

export function concat(parts: Int16Array[], length = parts.reduce((n, p) => n + p.length, 0)): Int16Array {
  const out = new Int16Array(length);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/**
 * After the bar is let go the glasses may still be sending the last pieces of speech (they wait
 * in a queue while Bluetooth is busy): `done` runs once nothing has come for `quiet` ms.
 */
export function whenQuiet(lastHeard: () => number, done: () => void, quiet = 250, max = 2500): void {
  const from = Date.now();
  const check = () => {
    const now = Date.now();
    if (now - lastHeard() >= quiet || now - from >= max) done();
    else setTimeout(check, 50);
  };
  setTimeout(check, quiet);
}

/**
 * The language being spoken, kept from one piece to the next. Whisper guessing it anew on every
 * short piece guessed wrong often (an Italian sentence heard as Spanish, and written as Spanish
 * words), which is most of what "it does not understand" was. Set by a piece of three words or
 * more; dropped after twenty seconds with nothing heard, so a new speaker is found again.
 */
export class Spoken {
  private lang = "";
  private at = 0;
  get(): string | undefined {
    if (this.lang && Date.now() - this.at > 20_000) this.lang = "";
    return this.lang || undefined;
  }
  heard(text: string, language?: string): void {
    if (text.trim().split(/\s+/).length >= 3 && language) this.lang = language.slice(0, 2);
    if (text.trim()) this.at = Date.now();
  }
  clear(): void { this.lang = ""; }
}
