// SPDX-License-Identifier: GPL-3.0-or-later
// What is playing on this Mac (Spotify or Music), with its progress running on the glasses.
// Tap: play / pause. Double tap: the next track.
import { execFile } from "node:child_process";
import type { App, UI } from "../../runtime/src/api.ts";

interface Track { app: string; playing: boolean; title: string; artist: string; position: number; duration: number }

// One AppleScript per player: state|title|artist|position s|duration s, or "" if it is not running.
const SCRIPTS: Record<string, string> = {
  Spotify: `if application "Spotify" is running then tell application "Spotify" to return (player state as string) & "|" & name of current track & "|" & artist of current track & "|" & (player position as string) & "|" & ((duration of current track) / 1000 as string)`,
  Music: `if application "Music" is running then tell application "Music" to return (player state as string) & "|" & name of current track & "|" & artist of current track & "|" & (player position as string) & "|" & (duration of current track as string)`,
};

const osa = (script: string) => new Promise<string>(resolve =>
  execFile("osascript", ["-e", script], { timeout: 3000 }, (err, out) => resolve(err ? "" : out.trim())));

let track: Track | null = null;
let readAt = 0;
let note = "";

async function read(): Promise<void> {
  if (process.platform !== "darwin") {
    note = "Now playing needs macOS";
    return;
  }
  for (const app of ["Spotify", "Music"]) {
    const out = await osa(SCRIPTS[app]);
    const [state, title, artist, pos, dur] = out.split("|");
    if (!title) continue;
    track = { app, playing: state === "playing", title, artist, position: parseFloat(pos.replace(",", ".")) || 0, duration: parseFloat(dur.replace(",", ".")) || 0 };
    readAt = Date.now();
    note = "";
    return;
  }
  track = null;
  note = "Nothing playing in Spotify or Music";
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

function draw(ui: UI) {
  if (!track) {
    ui.show(ui.screen().header("Now playing").text(note || "...", 320, 84, { center: true, level: 9 }));
    return;
  }
  const t = track;
  const pos = Math.min(t.duration, t.position + (t.playing ? (Date.now() - readAt) / 1000 : 0));
  const s = ui.screen().header("Now playing", t.app);
  const lines = ui.wrap(t.title, 560);
  s.text(lines[0] + (lines.length > 1 ? "..." : ""), 40, 50, { level: 15 });
  s.text(t.artist.toUpperCase(), 40, 84, { font: "small", level: 8 });
  // The progress: on the glasses' own clock, to the end of the track.
  const w = 560, now = t.duration ? Math.round((pos / t.duration) * w) : 0;
  s.box(40, 122, w, 4, { fill: 2, radius: 2 });
  s.box(40, 122, w, 4, {
    fill: t.playing ? 13 : 6, radius: 2,
    clip: { x: 40, y: 118, width: t.playing ? ui.move(now, w, Math.max(0, (t.duration - pos) * 1000)) : now, height: 12 },
  });
  s.text(mmss(pos), 40, 134, { font: "small", level: 7 });
  s.text(t.playing ? `-${mmss(t.duration - pos)}` : "PAUSED", 600, 134, { font: "small", level: 7, right: true });
  s.hints(["tap", t.playing ? "pause" : "play"], ["double", "next"]);
  ui.show(s);
}

export default {
  name: "Music",
  // What Juno can do with it ("cosa sai fare?" lists it).
  juno: {
    does: {"en": ["What is playing on the Mac, play and pause"], "it": ["Cosa suona sul Mac, play e pausa"]},
    say: {"en": ["open music"], "it": ["apri la musica"]},
  },
  desktop: true,
  async start(ui) {
    await read();
    draw(ui);
    ui.every(1000, () => draw(ui));            // the times
    ui.every(5000, async () => { await read(); draw(ui); }); // another track, a pause from the Mac
  },
  async input(gesture, ui) {
    if (!track) return;
    await osa(`tell application "${track.app}" to ${gesture === "tap" ? "playpause" : "next track"}`);
    await new Promise(r => setTimeout(r, 300));
    await read();
    draw(ui);
  },
} satisfies App;
