// SPDX-License-Identifier: GPL-3.0-or-later
/** glyphsim's glasses (tools/glyphsim): link v2 over TCP, each message after its 16-bit length. */
import { createConnection, type Socket } from "node:net";
import type { Glasses } from "./glasses.ts";
import { splitUploads, type Link } from "./link.ts";

export class SimLink implements Link {
  private sock: Socket | null = null;
  glasses!: Glasses;

  private readonly host: string;
  private readonly port: number;
  constructor(host: string, port: number) {
    this.host = host;
    this.port = port;
  }

  send(msg: Uint8Array): void {
    if (!this.sock || this.sock.destroyed) return;
    // Cut as for Bluetooth: behind this port there may be real glasses (scripts/glasses.sh bridge).
    for (const m of splitUploads(msg)) {
      const frame = Buffer.alloc(2 + m.length);
      frame.writeUInt16LE(m.length, 0);
      frame.set(m, 2);
      this.sock.write(frame);
    }
  }

  connect(): void {
    const s = createConnection({ host: this.host, port: this.port });
    let buf = Buffer.alloc(0);
    let queue = Promise.resolve();
    s.on("connect", () => {
      this.sock = s;
      this.glasses.log(`connected at ${this.host}:${this.port}`);
      this.glasses.hello();
    });
    s.on("data", (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 2 && buf.length >= 2 + buf.readUInt16LE(0)) {
        const len = buf.readUInt16LE(0);
        const msg = Buffer.from(buf.subarray(2, 2 + len));
        buf = buf.subarray(2 + len);
        queue = queue.then(() => this.glasses.received(msg));
      }
    });
    s.on("error", () => {});
    s.on("close", () => {
      if (this.sock === s) {
        this.sock = null;
        this.glasses.lost();
        this.glasses.log("disconnected");
      }
      setTimeout(() => this.connect(), 1000); // glyphsim restarted, or not up yet
    });
  }
}
