// SPDX-License-Identifier: GPL-3.0-or-later
/** The platform on a computer: the notes are a Markdown file (~/Documents/glyphOS/notes.md, or the sample). */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, watch, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { setPlatform, type Position } from "./platform.ts";

const MY_NOTES = join(homedir(), "Documents", "glyphOS", "notes.md");
const files: Record<string, () => string> = {
  notes: () => (existsSync(MY_NOTES) ? MY_NOTES : new URL("../../apps/notes/notes.md", import.meta.url).pathname),
};

/** An AppleScript date from a JS one (built from its parts: no locale in the way). */
function asDate(name: string, d: Date): string {
  return `set ${name} to current date\nset day of ${name} to 1\nset year of ${name} to ${d.getFullYear()}\n` +
    `set month of ${name} to ${d.getMonth() + 1}\nset day of ${name} to ${d.getDate()}\n` +
    `set time of ${name} to ${d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()}\n`;
}
const q = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

function osascript(script: string): Promise<void> {
  if (process.platform !== "darwin") return Promise.reject(new Error("only on a Mac"));
  return new Promise((resolve, reject) =>
    execFile("osascript", ["-e", script], e => (e ? reject(new Error(e.message.split("\n")[0])) : resolve())));
}

/** Where "the user" is, on a computer: told by hand (POST /gps?lat=&lon=), for the Navigator in the simulator. */
const watching = new Set<(p: Position) => void>();
let lastFix: Position | null = null;
export function gpsFix(p: Position): void {
  lastFix = p;
  for (const w of watching) w(p);
}

export function useNodePlatform(): void {
  setPlatform({
    kind: "desktop",
    watchPosition: fix => {
      watching.add(fix);
      if (lastFix) fix(lastFix);
      return () => watching.delete(fix);
    },
    readText: async key => {
      const f = files[key]?.();
      return f && existsSync(f) ? readFileSync(f, "utf8") : null;
    },
    writeText: async (key, value) => {
      if (key !== "notes") return;
      // Your own file, made if it was the sample.
      mkdirSync(dirname(MY_NOTES), { recursive: true });
      writeFileSync(MY_NOTES, value);
    },
    addEvent: e => osascript(
      asDate("s", e.start) + asDate("t", e.end) +
      `tell application "Calendar" to tell (first calendar whose writable is true) to make new event at end with properties ` +
      `{summary:${q(e.title)}, start date:s, end date:t${e.notes ? `, description:${q(e.notes)}` : ""}}`),
    addReminder: r => osascript(
      (r.due ? asDate("d", r.due) : "") +
      `tell application "Reminders" to make new reminder with properties {name:${q(r.title)}${r.due ? ", due date:d" : ""}}`),
    speak: text => new Promise(resolve => {
      if (process.platform !== "darwin") return resolve();
      execFile("say", [text], () => resolve()); // macOS's voice, in the system's language
    }),
    watchText: (key, changed) => {
      const f = files[key]?.();
      if (!f || !existsSync(f)) return () => {};
      const w = watch(f, () => changed());
      return () => w.close();
    },
  });
}
