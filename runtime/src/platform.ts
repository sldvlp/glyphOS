// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * What differs between the places the runtime runs: a computer (Node,
 * main.ts) or the phone app (companion/). The core (glasses, ui, session,
 * dashboard, link) and the portable apps use only this.
 */
export interface Platform {
  /** "desktop": Node on a computer (all apps); "mobile": the phone app (portable apps only). */
  kind: "desktop" | "mobile";
  /** A text the user keeps (the notes): null if there is none. */
  readText(key: string): Promise<string | null>;
  /** Called when that text changes; returns a function that stops it. */
  watchText(key: string, changed: () => void): () => void;
  /** Keeps a text (the notes: the assistant adds to them). */
  writeText?(key: string, value: string): Promise<void>;
  /** An event in the user's calendar. */
  addEvent?(e: { title: string; start: Date; end: Date; notes?: string }): Promise<void>;
  /**
   * The events in the phone's own calendars between two moments (iPhone: every account the phone has,
   * iCloud, Google, Exchange, TimeTree's synced calendar). Null when not allowed.
   */
  listEvents?(from: Date, to: Date, calendars?: string[]): Promise<{ title: string; start: Date; allDay: boolean }[] | null>;
  /** The phone's calendars, to choose from (and asks for access the first time). */
  listCalendars?(): Promise<{ id: string; title: string; color?: string }[]>;
  /** A reminder. */
  addReminder?(r: { title: string; due?: Date }): Promise<void>;
  /** Where the user is, as it changes (the phone's GPS); returns a function that stops it. */
  watchPosition?(fix: (p: Position) => void): () => void;
  /** A language model on this device (Apple's, or Qwen run by the app): no network. */
  /** `piece`: the answer so far, while it is written (shown at once). */
  deviceChat?(messages: { role: "system" | "user" | "assistant"; content: string }[], piece?: (text: string) => void, effort?: "quick" | "deep"): Promise<string>;
  /** The app on screen: off it the phone has no Metal, so answers go the short way round. */
  deviceOnScreen?(): Promise<boolean>;
  /** Drop what the phone's model is writing: the user asked something else. */
  deviceStopChat?(): Promise<void>;
  /** Another app on the phone, by name ("WhatsApp"): opened if it is there. */
  openPhoneApp?(name: string): Promise<boolean>;
  /** The way to a place in the phone's Maps: "car", "foot", "bike" or "transit". */
  openDirections?(to: { lat: number; lon: number; name?: string; mode?: string }): Promise<boolean>;
  /**
   * Places and addresses as typed, near a point (iPhone: Apple Maps' search: shops, stations,
   * house numbers). Without it: OpenStreetMap's Photon.
   */
  searchPlaces?(query: string, near?: { latitude: number; longitude: number } | null): Promise<{ name: string; detail?: string; at: [number, number] }[]>;
  /** Says `text` out loud (the glasses have no speaker: the phone's, the computer's, earphones). */
  speak?(text: string, language?: string): Promise<void>;
  /**
   * Speech to text on this device. `language`: BCP 47 ("it-IT"), or "auto" (the device tries the
   * likely ones and keeps the surest); the answer says which.
   */
  /** quick: one try (what it heard so far, while listening), not every way the phone has. */
  deviceTranscribe?(wav: Uint8Array, language: string, quick?: boolean): Promise<{ text: string; language?: string; error?: string }>;
  /**
   * The device's own translator, where it has one (the iPhone's, on the phone, at once). status:
   * "ok"; "download" (its languages are not on the phone yet); anything else: not to be had.
   */
  deviceTranslate?(text: string, from: string, to: string): Promise<{ text: string; status: string }>;
  /**
   * A WebSocket to something on the home network that signs its own certificate (an LG
   * television): the browser's own refuses those. Without it: the plain WebSocket.
   */
  lanSocket?(url: string, on: { text(t: string): void; closed(error?: string): void }): Promise<{ send(text: string): Promise<void>; close(): void }>;
  /** Wake-on-LAN: a device of the home network that is off, to turn on. */
  wake?(host: string, mac: string): Promise<void>;
  /** Opens an address outside the app (a mail drafted: mailto:, a page). */
  openUrl?(url: string): void;
}

export interface Position {
  latitude: number;
  longitude: number;
  /** m/s, or null */
  speed: number | null;
  /** degrees from north, or null */
  heading: number | null;
  accuracy: number;
  at: number;
}

let current: Platform = {
  kind: "desktop",
  readText: async () => null,
  watchText: () => () => {},
};

export const platform = (): Platform => current;
export function setPlatform(p: Platform): void {
  current = p;
}

/** Base64 to bytes, without Node's Buffer. */
export function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
