// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * What the lenses show, in the app: glyphOS's own shell (lens/lens.c, WebAssembly) running here as
 * a third lens. It follows the right arm's view (VIEW events, the packet the arms send each other)
 * and draws the very messages the phone sends the glasses, so it shows what they show, smoothly,
 * at the phone's frame rate.
 */
const W = 640, H = 200;

interface Exports {
  memory: WebAssembly.Memory;
  lens_init(): void;
  lens_inbox(): number;
  lens_fb(): number;
  lens_view(len: number, now: number): void;
  lens_host(len: number, now: number): void;
  lens_frame(now: number): number;
  lens_batteries?(left: number, right: number): void;
  lens_master?(on: number, now: number): void;
  lens_gesture?(g: number, left: number, now: number): void;
}

export class Lens {
  private x: Exports | null = null;
  private image = new ImageData(W, H);
  private ctx: CanvasRenderingContext2D;
  private running = false;
  /** The first view arrived: the lens shows something. */
  onLive: (() => void) | null = null;
  private live = false;

  constructor(canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d")!;
  }

  async load(url = "lens.wasm"): Promise<void> {
    const bytes = await (await fetch(url)).arrayBuffer();
    const local = () => {
      const d = new Date();
      return Math.floor(d.getTime() / 1000) - d.getTimezoneOffset() * 60;
    };
    const { instance } = await WebAssembly.instantiate(bytes, {
      env: {
        local_epoch: local,
        // As the glasses themselves (master): what they would tell the phone.
        lens_event: (ptr: number, len: number) => {
          const m = new Uint8Array(this.x!.memory.buffer, ptr, len).slice();
          queueMicrotask(() => this.onEvent?.(m));
        },
      },
      wasi_snapshot_preview1: { fd_close: () => 0, fd_seek: () => 0, fd_write: () => 0 },
    });
    this.x = instance.exports as unknown as Exports;
    this.x.lens_init();
  }

  private put(msg: Uint8Array): number {
    const n = Math.min(msg.length, 4096);
    new Uint8Array(this.x!.memory.buffer, this.x!.lens_inbox(), n).set(msg.subarray(0, n));
    return n;
  }

  /** A VIEW event (its packet, the event byte stripped). */
  view(packet: Uint8Array): void {
    if (!this.x) return;
    this.x.lens_view(this.put(packet), performance.now());
    if (!this.live) {
      this.live = true;
      this.onLive?.();
    }
    this.start();
  }

  /** On its own (no glasses to follow): the screen on, on `tab` (0 the Dashboard). A preview. */
  stand(tab = 0, battery = 80): void {
    if (!this.x) return;
    const p = new Uint8Array(44);
    p[0] = 0x67; p[1] = 9; p[2] = 1; p[3] = 1; p[4] = tab; p[9] = battery;
    const v = new DataView(p.buffer), now = Math.floor(performance.now());
    v.setUint32(32, now, true);
    v.setUint32(36, now, true);
    this.x.lens_view(this.put(p), performance.now());
    this.start();
  }

  /** Each arm's battery (-1 unknown): the top bar shows both, as the lenses do. */
  batteries(left: number, right: number): void {
    this.x?.lens_batteries?.(left, right);
  }

  /** As the glasses themselves: an event for the phone (a link v2 message), as the right arm sends them. */
  onEvent: ((msg: Uint8Array) => void) | null = null;
  /** This lens as the glasses themselves (no glasses at hand), or following the real ones again. */
  master(on: boolean): void {
    if (!this.x?.lens_master) return;
    this.x.lens_master(on ? 1 : 0, performance.now());
    if (on && !this.live) { this.live = true; this.onLive?.(); }
    this.start();
  }
  /** A touch bar's gesture, on the lens as the glasses: 1 tap, 2 double tap, 3 held, 4 let go. */
  gesture(g: number, left: boolean): void {
    this.x?.lens_gesture?.(g, left ? 1 : 0, performance.now());
    this.start();
  }

  /** A message the phone sent the glasses. */
  host(msg: Uint8Array): void {
    if (!this.x || msg.length > 4096) return;
    this.x.lens_host(this.put(msg), performance.now());
    this.start();
  }

  /** Frames while something moves; idle otherwise (the Dashboard's clock ticks by itself each second). */
  private start(): void {
    if (this.running || !this.x) return;
    this.running = true;
    const tick = () => {
      if (!this.x) return;
      const r = this.x.lens_frame(performance.now());
      if (r & 1) this.draw();
      if (r & 2 && document.visibilityState === "visible") requestAnimationFrame(tick);
      else this.running = false;
    };
    requestAnimationFrame(tick);
  }

  /** The Dashboard's clock and numbers: a frame now and then even when nothing moves. */
  keepTicking(): void {
    setInterval(() => document.visibilityState === "visible" && this.start(), 1000);
  }

  private draw(): void {
    const fb = new Uint8Array(this.x!.memory.buffer, this.x!.lens_fb(), (W / 2) * H);
    const d = this.image.data;
    for (let i = 0, p = 0; i < fb.length; i++) {
      const b = fb[i];
      for (const level of [b >> 4, b & 15]) {
        const k = level / 15;
        d[p] = 61 * k; d[p + 1] = 255 * k; d[p + 2] = 110 * k; d[p + 3] = 255;
        p += 4;
      }
    }
    this.ctx.putImageData(this.image, 0, 0);
  }
}
