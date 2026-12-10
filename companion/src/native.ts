// SPDX-License-Identifier: GPL-3.0-or-later
/** The app's own native part (native/glyph-native): the phone's model and recognizer, Android's notifications. */
import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export interface GlyphNativePlugin {
  available(o?: { model?: string }): Promise<{ chat: boolean; speech: boolean; notifications: boolean; apple?: boolean; local?: boolean; localModel?: string; localSize?: string }>;
  chat(o: { messages?: { role: string; content: string }[]; system: string; prompt: string; model?: string; local?: boolean; maxTokens?: number }): Promise<{ text: string }>;
  /** Whisper on the phone (glyphOS's own recognizer, the only one). */
  transcribe(o: { wav: string; language: string }): Promise<{ text: string; language?: string; error?: string; by?: string }>;
  /** Whisper on the phone (WhisperKit): glyphOS's own recognizer, every language. */
  whisperStatus(): Promise<{ downloaded: boolean; downloading: boolean; ready?: boolean; preparing?: boolean; error?: string; seconds?: number; expected?: number; model: string; size: string }>;
  /** A file to the share sheet (AirDrop, Files, Messages). data: base64. */
  shareFile(o: { data: string; name: string }): Promise<void>;
  copyText(o: { text: string }): Promise<{ length: number }>;
  /** What the app was doing when it last crashed (once; "" none). */
  lastCrash(): Promise<{ text: string; step?: string }>;
  whisperDownload(): Promise<{ done: boolean }>;
  whisperDelete(): Promise<void>;
  addListener(event: "whisperProgress", fn: (p: { fraction: number }) => void): Promise<PluginListenerHandle>;
  downloadModel(o: { model?: string }): Promise<{ done: boolean }>;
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
