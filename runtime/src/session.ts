// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Glyph CFW's session, with resource ids used again once they are evicted.
 * The glasses keep a fixed number of resources (GX_MAX_RESOURCES, 256): an app
 * that redraws all day would otherwise run past it.
 */
import { CfwSession } from "@gabrielevierti/glyph/cfw";

export class Session extends CfwSession {
  private free: number[] = [];

  constructor(...args: ConstructorParameters<typeof CfwSession>) {
    super(...args);
    // Glyph keeps a copy of the glasses here (every upload decoded, every list parsed) and a log of
    // every message sent, for its tests: on the phone that is work and memory for nothing, at
    // every frame. Only the screen buffer is read (screen()): kept, the rest does nothing.
    const self = this as any;
    self.glasses = { screen: new Uint8Array(640 * 200), upload() {}, evict() {}, setRoot() {}, frame() { return null; } };
    // Sent, not logged (CfwSession's own keeps every message, for ever).
    self.post = (message: Uint8Array) => (self.transport ? self.transport.send(message) : Promise.resolve());
  }

  resource(key: string, bytes: Uint8Array): number {
    const self = this as any; // CfwSession's own bookkeeping: `held` (key -> id) and `nextId`
    if (!self.held.has(key) && this.free.length) {
      const next = self.nextId;
      self.nextId = this.free.pop();
      try {
        return super.resource(key, bytes);
      } finally {
        self.nextId = next;
      }
    }
    return super.resource(key, bytes);
  }

  evict(key: string): void {
    const known = (this as any).held.get(key);
    super.evict(key);
    if (known) this.free.push(known.id);
  }
}
