// SPDX-License-Identifier: GPL-3.0-or-later
/** The app's own native part (native/glyph-native): the phone's model and recognizer, Android's notifications. */
import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export interface GlyphNativePlugin {
  available(o?: { model?: string }): Promise<{ chat: boolean; speech: boolean; notifications: boolean; apple?: boolean; local?: boolean; localModel?: string; localSize?: string }>;
  chat(o: { messages?: { role: string; content: string }[]; system: string; prompt: string; model?: string; fallback?: string; local?: boolean; maxTokens?: number }): Promise<{ text: string; stopped?: boolean }>;
  /** Whisper on the phone (glyphOS's own recognizer, the only one). */
  transcribe(o: { wav: string; language: string }): Promise<{ text: string; language?: string; error?: string; by?: string }>;
  /** Whisper on the phone (WhisperKit): glyphOS's own recognizer, every language. */
  whisperStatus(): Promise<{ downloaded: boolean; downloading: boolean; ready?: boolean; preparing?: boolean; error?: string; seconds?: number; expected?: number; model: string; size: string; ane?: boolean; aneUsed?: boolean; stage?: string; aneWhy?: string; aneTries?: number; memFree?: number }>;
  /** On Wi-Fi now: the gigabytes of setting up do not go over the phone's own data. */
  onWifi(): Promise<{ value: boolean }>;
  /** iPhone: keep the app running with the phone locked (coarse position, the GPS off). */
  keepAlive(o: { on: boolean }): Promise<void>;
  /** A WebSocket to something on the home network (it may sign its own certificate). Events: "lan". */
  lanOpen(o: { url: string }): Promise<{ id: number }>;
  lanSend(o: { id: number; text: string }): Promise<void>;
  lanClose(o: { id: number }): Promise<void>;
  /** Wake-on-LAN to a device of the home network. */
  wake(o: { host: string; mac: string }): Promise<void>;
  /** The iPhone's own translator (on the phone). status: ok, download, unsupported, unavailable, error. */
  translate(o: { text: string; from: string; to: string }): Promise<{ text: string; status: string; error?: string }>;
  /** A file to the share sheet (AirDrop, Files, Messages). data: base64. */
  shareFile(o: { data: string; name: string }): Promise<void>;
  copyText(o: { text: string }): Promise<{ length: number }>;
  /** The app on screen right now: off it the phone has no Metal, so the smaller model answers. */
  onScreen(): Promise<{ onScreen: boolean }>;
  /** Drop what the model is writing: something else was asked. */
  stopChat(): Promise<void>;
  /** Another app on the phone, by name ("WhatsApp"): opened if it is there. */
  openPhoneApp(o: { name: string }): Promise<{ opened: boolean }>;
  /** The way to a place in the phone's Maps (which knows trains and buses). */
  openDirections(o: { lat: number; lon: number; name?: string; mode?: string }): Promise<{ opened: boolean }>;
  /** What the app was doing when it last crashed (once; "" none). */
  lastCrash(): Promise<{ text: string; step?: string }>;
  whisperDownload(o?: { wifiOnly?: boolean }): Promise<{ done: boolean }>;
  whisperDelete(): Promise<void>;
  addListener(event: "whisperProgress", fn: (p: { fraction: number }) => void): Promise<PluginListenerHandle>;
  /** `wifiOnly`: iOS holds it back off Wi-Fi (the app's own first-run download). */
  downloadModel(o: { model?: string; wifiOnly?: boolean }): Promise<{ done: boolean }>;
  deleteModel(o: { model?: string }): Promise<void>;
  notificationAccess(): Promise<{ granted: boolean; supported: boolean }>;
  openNotificationSettings(): Promise<void>;
  /** iPhone: Apple Maps' search (MapKit), near a point. */
  searchPlaces(o: { query: string; lat?: number; lon?: number }): Promise<{ places: { name: string; detail: string; lat: number; lon: number }[] }>;
  addListener(event: "notification", fn: (n: { app: string; title: string; text: string; key?: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: "notificationRemoved", fn: (n: { key: string }) => void): Promise<PluginListenerHandle>;
  /** Android: the notifications already in the phone's list, again as "notification" events. */
  replayNotifications(): Promise<void>;
  addListener(event: "chatPiece", fn: (p: { text: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: "modelProgress", fn: (p: { fraction: number; model: string }) => void): Promise<PluginListenerHandle>;
}

export const GlyphNative = registerPlugin<GlyphNativePlugin>("GlyphNative");

export function toBase64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
