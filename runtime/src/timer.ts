// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The timer, one for the glasses: the Timer app shows it, the phone's app and the assistant set it
 * ("a timer for 5 minutes"). When it rings: a notification, the Timer on the glasses with the screen
 * on, and the phone says it (the glasses have no speaker).
 */
import { platform } from "./platform.ts";

export interface TimerState { total: number; left: number; running: boolean; done: boolean; label: string }

type Ring = (label: string) => void;

class Timer {
  private total = 5 * 60_000;
  private left = this.total;
  private endsAt = 0;
  private running = false;
  private done = false;
  private label = "";
  private alarm: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<() => void>();
  /** Set by whoever has the glasses (runtime/glasses.ts): the Timer on show, the screen on, a notification. */
  ringers = new Set<Ring>();

  get state(): TimerState {
    return { total: this.total, left: this.running ? Math.max(0, this.endsAt - Date.now()) : this.left, running: this.running, done: this.done, label: this.label };
  }

  on(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed(): void {
    for (const l of this.listeners) l();
  }

  /** Sets the length (stopped). */
  set(ms: number, label = ""): void {
    if (this.alarm) clearTimeout(this.alarm);
    this.total = this.left = Math.max(1000, Math.round(ms));
    this.running = this.done = false;
    this.label = label;
    this.changed();
  }

  start(ms?: number, label?: string): void {
    if (ms != null) this.set(ms, label ?? "");
    if (this.done || this.left <= 0) this.left = this.total;
    this.done = false;
    this.running = true;
    this.endsAt = Date.now() + this.left;
    if (this.alarm) clearTimeout(this.alarm);
    this.alarm = setTimeout(() => this.ring(), this.left);
    this.changed();
  }

  pause(): void {
    if (!this.running) return;
    this.left = Math.max(0, this.endsAt - Date.now());
    this.running = false;
    if (this.alarm) clearTimeout(this.alarm);
    this.changed();
  }

  reset(): void {
    this.set(this.total, this.label);
  }

  private ring(): void {
    this.running = false;
    this.done = true;
    this.left = 0;
    this.changed();
    const what = this.label || `${minutes(this.total)} timer`;
    for (const r of this.ringers) r(what);
    platform().speak?.(`Time's up: ${what}`).catch(() => {});
  }
}

export function minutes(ms: number): string {
  const s = Math.round(ms / 1000);
  return s % 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} min` : `${s / 60} min`;
}

export const timer = new Timer();

/** A stopwatch Juno keeps ("start a stopwatch", "how long has it been?", "a lap", "stop it"). */
export const stopwatch = {
  since: 0, before: 0, laps: [] as number[],
  elapsed(): number { return this.before + (this.since ? Date.now() - this.since : 0); },
  start(): void { if (!this.since) this.since = Date.now(); },
  stop(): void { this.before = this.elapsed(); this.since = 0; },
  lap(): number { const t = this.elapsed(); this.laps.push(t); return t - (this.laps[this.laps.length - 2] ?? 0); },
  reset(): void { this.since = 0; this.before = 0; this.laps = []; },
};
/** "1 h 2 min 5 s", "3 min 12 s", "8.4 s". */
export function span(ms: number): string {
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  if (h) return `${h} h ${m} min ${s % 60} s`;
  if (m) return `${m} min ${s % 60} s`;
  return `${(ms / 1000).toFixed(1)} s`;
}
