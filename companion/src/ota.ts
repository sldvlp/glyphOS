// SPDX-License-Identifier: GPL-3.0-or-later
/** A glyphOS build onto both arms from the phone, one arm after the other, as scripts/ota.sh does. */
import type { Arm, Pair } from "./ble.ts";
import { appImage } from "./smp.ts";

const IMAGE = 1, OS = 0;
const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, "0")).join("");

async function slots(arm: Arm): Promise<{ hash: string; active: boolean; pending: boolean; permanent: boolean }[]> {
  const r = await arm.smp(0, IMAGE, 0, {});
  return (r.images ?? []).map((i: any) => ({ hash: hex(i.hash ?? new Uint8Array()), active: !!i.active, pending: !!i.pending, permanent: !!i.permanent }));
}

export async function flash(pair: Pair, file: Uint8Array, fileName: string, say: (s: string, progress?: number) => void): Promise<void> {
  const img = await appImage(file, fileName);
  const want = hex(img.hash);
  say(`${img.name}: ${Math.round(img.data.length / 1024)} KB`);
  for (const side of ["L", "R"] as const) {
    const arm = pair.arms[side];
    if (!arm?.connected) { say(`the ${side === "L" ? "left" : "right"} arm is not connected: skipped`); continue; }
    const label = side === "L" ? "Sinistro" : "Destro";
    const before = await slots(arm);
    if (before.some(s => s.active && s.hash === want)) { say(`${label}: ha già questa versione`); continue; }
    // The upload: chunks of 1 KB (the arm takes up to 2.4 KB a request). "sha": the whole file's, for resuming.
    const sha = new Uint8Array(await crypto.subtle.digest("SHA-256", img.data));
    const t0 = Date.now();
    let off = 0;
    while (off < img.data.length) {
      const data = img.data.subarray(off, off + 1024);
      const body: any = off === 0 ? { image: 0, len: img.data.length, off, sha, data } : { off, data };
      const r = await arm.smp(2, IMAGE, 1, body, 15000);
      off = typeof r.off === "number" ? r.off : off + data.length;
      const kbs = off / 1024 / Math.max(0.1, (Date.now() - t0) / 1000);
      say(`${label}: ${Math.round((off / img.data.length) * 100)}%  ${kbs.toFixed(1)} KB/s`, off / img.data.length);
    }
    const staged = await slots(arm);
    if (!staged.some(s => !s.active && s.hash === want)) throw new Error(`${label}: l'immagine non è nel secondo slot, mi fermo (niente è cambiato)`);
    await arm.smp(2, IMAGE, 0, { hash: img.hash, confirm: true });
    const marked = await slots(arm);
    if (!marked.some(s => s.hash === want && (s.pending || s.permanent))) throw new Error(`${label}: non segnata per l'installazione, mi fermo`);
    say(`${label}: riavvio (non togliere l'alimentazione)`);
    try { await arm.smp(2, OS, 5, {}, 3000); } catch { /* it may go before it answers */ }
    // Back in a minute or so: look for it again before the other arm.
    await arm.disconnect();
    delete pair.arms[side];
    let back = false;
    for (let t = 0; t < 12 && !back; t++) {
      await new Promise(r => setTimeout(r, 5000));
      await pair.find(5);
      back = !!pair.arms[side]?.connected;
    }
    if (!back) throw new Error(`${label}: non è tornato entro un minuto: guarda con scripts/ota.sh dal Mac`);
    say(`${label}: aggiornato`);
  }
}
