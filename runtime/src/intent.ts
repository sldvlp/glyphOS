// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * What an app is opened for: the assistant opens Weather "on the next days", the Navigator "to
 * the Duomo"... The opener leaves it here; the app takes it when it starts.
 */
import type { Visual } from "./visual.ts";

const pending = new Map<string, Record<string, unknown>>();

export function setIntent(app: string, data: Record<string, unknown>): void {
  pending.set(app.toLowerCase(), data);
}

/**
 * Juno, from the phone: typed questions go to `ask` (juno.ts), its answers come out to `heard`
 * (the phone's Juno page shows the conversation).
 */
export const assistantLink = {
  ask: null as ((text: string) => void) | null,
  heard: new Set<(turn: { question: string; answer: string; error?: boolean; link?: { label: string; url: string }; visual?: Visual }) => void>(),
};

export function takeIntent(app: string): Record<string, unknown> | null {
  const k = app.toLowerCase();
  const d = pending.get(k) ?? null;
  pending.delete(k);
  return d;
}
