// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Juno's memory: every question and its answer (and what it showed: a list, a table, a chart),
 * with the time and tags, kept on the phone, not forgotten (the more it is used, the more it
 * knows); and what the user asked it to remember ("ricordati che…"), its facts about the user.
 * The phone's Juno page shows it and searches it; Juno searches it too ("cosa le avevo chiesto su
 * Nvidia?") and reads it before answering (juno.ts: the context).
 */
import { platform } from "./platform.ts";
import type { Visual } from "./visual.ts";

export interface Remembered {
  id: string;
  at: number;
  question: string;
  answer: string;
  tags: string[];
  visual?: Visual;
  link?: { label: string; url: string };
  /** Something the user asked to remember (always in Juno's context). */
  fact?: boolean;
}

const KEY = "juno.memory";
const MAX = 20000; // the oldest exchanges go only past this many (facts stay)
let items: Remembered[] | null = null;
const listeners = new Set<() => void>();

/** Words that say nothing about the subject: not tags. */
const COMMON = new Set("quanto quanta quanti quante chiesto chiedo consigliami consiglia dimmelo dimmi parlami potresti vorrei sapere mostrami aprimi cercami trovami ancora sempre perche quando questo questa quello quella oggi domani adesso please could would should tell about which where there".split(" "));
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

async function load(): Promise<Remembered[]> {
  if (items) return items;
  try {
    const raw = await platform().readText(KEY);
    items = raw ? (JSON.parse(raw) as Remembered[]) : [];
  } catch { items = []; }
  return purge();
}

/** Past the limit, the oldest exchanges go (what the user asked to remember never does). */
function purge(): Remembered[] {
  const all = items ?? [];
  const over = all.length - MAX;
  if (over > 0) {
    let n = over;
    items = all.filter(m => m.fact || n-- <= 0);
  } else items = all;
  return items!;
}

/** What the user asked Juno to remember, oldest first. */
export async function facts(): Promise<Remembered[]> {
  return (await load()).filter(m => m.fact);
}

async function save(): Promise<void> {
  try { await platform().writeText?.(KEY, JSON.stringify(items ?? [])); } catch (e) { console.error(e); }
  for (const f of listeners) { try { f(); } catch (e) { console.error(e); } }
}

/** Told when the memory changes (the phone's page). */
export function onMemory(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Tags for an exchange: the skill's own, then the names in the question ("Nvidia", "Roma"). */
export function tagsFor(question: string, given: string[] = []): string[] {
  const names = (question.match(/\b[A-ZÀ-Ý][\p{L}\d&.-]{2,}/gu) ?? []).filter(w => !/^(Juno|Che|Cosa|Come|Quanto|Quando|Dove|Perch|Mi|Il|La|Lo|Le|Gli|Un|Una|The|What|How|When|Where|Why)$/i.test(w));
  const words = fold(question).split(/[^a-z0-9]+/).filter(w => w.length >= 6 && !COMMON.has(w)).slice(0, 3);
  return [...new Set([...given, ...names.map(n => n.toLowerCase()), ...words])].slice(0, 8);
}

export async function remember(m: Omit<Remembered, "id" | "at"> & { at?: number }): Promise<Remembered> {
  const all = await load();
  const entry: Remembered = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, at: m.at ?? Date.now(), ...m };
  all.push(entry);
  purge();
  await save();
  return entry;
}

/** Newest first; `query` matches the words and the tags (accents and case aside), all of its words. */
export async function recall(query = "", limit = 200): Promise<Remembered[]> {
  const all = (await load()).slice().reverse();
  const words = fold(query).split(/\s+/).filter(w => w.length > 1);
  if (!words.length) return all.slice(0, limit);
  return all.filter(m => {
    const hay = fold(`${m.question} ${m.answer} ${m.tags.join(" ")}`);
    return words.every(w => hay.includes(w));
  }).slice(0, limit);
}

export async function forget(id?: string): Promise<void> {
  await load();
  items = id ? items!.filter(m => m.id !== id) : [];
  await save();
}
