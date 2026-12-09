// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The user's notes: one Markdown text (the phone keeps it, a computer has notes.md), a note per
 * "# Title", an optional "tags: a, b" line under it, then its text. The Notes app shows them as a
 * list; the assistant finds, reads, writes and deletes them.
 */
import { platform } from "./platform.ts";

export interface Note { title: string; tags: string[]; body: string }

export function parseNotes(text: string): Note[] {
  const out: Note[] = [];
  let cur: Note | null = null;
  const lead: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const h = /^#{1,3}\s+(.*)/.exec(line);
    if (h) {
      if (cur) out.push(cur);
      cur = { title: h[1].trim(), tags: [], body: "" };
      continue;
    }
    if (!cur) { lead.push(line); continue; }
    const t = /^tags?:\s*(.*)$/i.exec(line);
    if (t && !cur.body.trim() && !cur.tags.length) {
      cur.tags = t[1].split(/[,#]/).map(x => x.trim()).filter(Boolean);
      continue;
    }
    cur.body += (cur.body ? "\n" : "") + line;
  }
  if (cur) out.push(cur);
  // Text before any title: a note of its own.
  if (lead.join("").trim()) out.unshift({ title: "Notes", tags: [], body: lead.join("\n") });
  return out.map(n => ({ ...n, body: n.body.replace(/^\s*---+\s*$/gm, "").trim() }));
}

export function writeNotes(notes: Note[]): string {
  return notes.map(n => `# ${n.title}\n${n.tags.length ? `tags: ${n.tags.join(", ")}\n` : ""}${n.body.trim()}\n`).join("\n");
}

export async function loadNotes(): Promise<Note[]> {
  return parseNotes((await platform().readText("notes")) ?? "");
}

export async function saveNotes(notes: Note[]): Promise<void> {
  const p = platform();
  if (!p.writeText) throw new Error("Notes cannot be written here.");
  await p.writeText("notes", writeNotes(notes));
}

const words = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/[^a-z0-9]+/).filter(w => w.length > 1);

/** The notes that match `query`, best first (title, then tags, then text). */
export function findNotes(notes: Note[], query: string): Note[] {
  const q = words(query);
  if (!q.length) return [];
  const score = (n: Note) => {
    const t = words(n.title), g = n.tags.flatMap(words), b = words(n.body);
    let s = 0;
    for (const w of q) {
      if (t.includes(w)) s += 5; else if (t.some(x => x.startsWith(w) || w.startsWith(x))) s += 3;
      if (g.some(x => x === w || x.startsWith(w))) s += 4;
      if (b.includes(w)) s += 1;
    }
    return s;
  };
  return notes.map(n => ({ n, s: score(n) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s).map(x => x.n);
}

/** The note called (about) `title`: exact first, then the best match. */
export function noteNamed(notes: Note[], title: string): Note | null {
  const t = title.trim().toLowerCase();
  return notes.find(n => n.title.toLowerCase() === t) ?? findNotes(notes, title)[0] ?? null;
}
