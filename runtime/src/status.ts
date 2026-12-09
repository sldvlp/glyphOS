// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * How glyphOS is doing, for Juno ("funziona tutto?", "ci sono problemi?"): the glasses (each arm
 * connected, its version, its battery, its touch bar, its panel), the app, what listens and what
 * answers. The platform says what it knows (`setStatusSource`: the phone app reads each arm's
 * diagnostics); Juno says what is fine, and what is not and how to fix it.
 */
import { missing } from "./ai.ts";
import type { Lang } from "./skills.ts";
import type { Visual } from "./visual.ts";

export interface ArmFacts {
  connected: boolean;
  version?: string;
  battery?: number; // %, or undefined
  touchErr?: number; // 0 fine
  panelOk?: boolean;
  safe?: boolean; // safe mode
}
export interface StatusFacts {
  /** Both arms paired and talking. */
  connected: boolean;
  arms: { L?: ArmFacts; R?: ArmFacts };
  /** The app's version, and the glyphOS it was built with (the one the glasses should run). */
  app: string;
  os: string;
}

let source: (() => Promise<StatusFacts>) | null = null;
export function setStatusSource(f: () => Promise<StatusFacts>): void {
  source = f;
}

type T = Record<Lang, string>;
const S = {
  allGood: { it: "Tutto regolare: occhiali connessi ({b}), glyphOS {v} su entrambi i bracci, app {a}; voce e risposte pronte.", en: "All fine: glasses connected ({b}), glyphOS {v} on both arms, app {a}; listening and answering ready.", es: "Todo en orden: gafas conectadas ({b}), glyphOS {v} en ambos brazos, app {a}; voz y respuestas listas.", fr: "Tout va bien : lunettes connectées ({b}), glyphOS {v} sur les deux branches, app {a} ; voix et réponses prêtes.", de: "Alles in Ordnung: Brille verbunden ({b}), glyphOS {v} auf beiden Bügeln, App {a}; Sprache und Antworten bereit.", pt: "Tudo em ordem: óculos ligados ({b}), glyphOS {v} nas duas hastes, app {a}; voz e respostas prontas." },
  problems: { it: "Ho trovato {n}: {l}", en: "I found {n}: {l}", es: "He encontrado {n}: {l}", fr: "J'ai trouvé {n} : {l}", de: "Ich habe {n} gefunden: {l}", pt: "Encontrei {n}: {l}" },
  one: { it: "un problema", en: "one problem", es: "un problema", fr: "un problème", de: "ein Problem", pt: "um problema" },
  many: { it: "{k} problemi", en: "{k} problems", es: "{k} problemas", fr: "{k} problèmes", de: "{k} Probleme", pt: "{k} problemas" },
  noSource: { it: "Da qui non vedo lo stato degli occhiali: apra l'app glyphOS sul telefono.", en: "I can't see the glasses' state from here: open the glyphOS app on the phone.", es: "Desde aquí no veo el estado de las gafas: abra la app glyphOS en el teléfono.", fr: "D'ici je ne vois pas l'état des lunettes : ouvrez l'app glyphOS sur le téléphone.", de: "Von hier sehe ich den Zustand der Brille nicht: öffnen Sie die glyphOS-App am Telefon.", pt: "Daqui não vejo o estado dos óculos: abra a app glyphOS no telefone." },
  notConnected: { it: "gli occhiali non sono connessi (li connetta dall'app)", en: "the glasses aren't connected (connect them in the app)", es: "las gafas no están conectadas (conéctelas en la app)", fr: "les lunettes ne sont pas connectées (connectez-les dans l'app)", de: "die Brille ist nicht verbunden (in der App verbinden)", pt: "os óculos não estão ligados (ligue-os na app)" },
  armMissing: { it: "il braccio {s} non è connesso", en: "the {s} arm isn't connected", es: "el brazo {s} no está conectado", fr: "la branche {s} n'est pas connectée", de: "der {s} Bügel ist nicht verbunden", pt: "a haste {s} não está ligada" },
  oldOs: { it: "gli occhiali hanno glyphOS {g}, l'app è fatta per {o} (aggiorni dal Mac: scripts/ota.sh flash)", en: "the glasses run glyphOS {g}, the app is made for {o} (update from the Mac: scripts/ota.sh flash)", es: "las gafas tienen glyphOS {g}, la app es para {o} (actualice desde el Mac: scripts/ota.sh flash)", fr: "les lunettes ont glyphOS {g}, l'app est faite pour {o} (mettez à jour depuis le Mac : scripts/ota.sh flash)", de: "die Brille hat glyphOS {g}, die App ist für {o} (vom Mac aktualisieren: scripts/ota.sh flash)", pt: "os óculos têm glyphOS {g}, a app é para {o} (atualize no Mac: scripts/ota.sh flash)" },
  split: { it: "i due bracci hanno versioni diverse (sinistro {l}, destro {r})", en: "the two arms run different versions (left {l}, right {r})", es: "los dos brazos tienen versiones distintas (izquierdo {l}, derecho {r})", fr: "les deux branches ont des versions différentes (gauche {l}, droite {r})", de: "die zwei Bügel haben verschiedene Versionen (links {l}, rechts {r})", pt: "as duas hastes têm versões diferentes (esquerda {l}, direita {r})" },
  safe: { it: "il braccio {s} è in modalità provvisoria (un riavvio andato male: lo rimetta nella custodia)", en: "the {s} arm is in safe mode (a failed start: put it back in the case)", es: "el brazo {s} está en modo seguro (póngalo en el estuche)", fr: "la branche {s} est en mode sans échec (remettez-la dans l'étui)", de: "der {s} Bügel ist im abgesicherten Modus (zurück ins Etui legen)", pt: "a haste {s} está em modo de segurança (ponha-a no estojo)" },
  battery: { it: "la batteria del braccio {s} è al {p}%", en: "the {s} arm's battery is at {p}%", es: "la batería del brazo {s} está al {p}%", fr: "la batterie de la branche {s} est à {p} %", de: "der Akku des {s} Bügels steht bei {p} %", pt: "a bateria da haste {s} está a {p}%" },
  touch: { it: "la barra touch del braccio {s} non risponde (errore {e}): spenga e riaccenda gli occhiali; se resta così mi mandi il log del braccio {s}", en: "the {s} arm's touch bar doesn't answer (error {e}): turn the glasses off and on; if it stays so, send me the {s} arm's log", es: "la barra táctil {s} no responde (error {e}): apague y encienda las gafas", fr: "la barre tactile {s} ne répond pas (erreur {e}) : éteignez et rallumez les lunettes", de: "die {s} Touch-Leiste antwortet nicht (Fehler {e}): Brille aus- und einschalten", pt: "a barra tátil {s} não responde (erro {e}): desligue e ligue os óculos" },
  panel: { it: "il display del braccio {s} non risponde", en: "the {s} arm's display doesn't answer", es: "la pantalla del brazo {s} no responde", fr: "l'écran de la branche {s} ne répond pas", de: "das Display des {s} Bügels antwortet nicht", pt: "o ecrã da haste {s} não responde" },
  speech: { it: "il riconoscimento vocale non è pronto ({e})", en: "speech recognition isn't ready ({e})", es: "el reconocimiento de voz no está listo ({e})", fr: "la reconnaissance vocale n'est pas prête ({e})", de: "die Spracherkennung ist nicht bereit ({e})", pt: "o reconhecimento de voz não está pronto ({e})" },
  chat: { it: "il modello per le risposte non è pronto ({e})", en: "the answering model isn't ready ({e})", es: "el modelo de respuestas no está listo ({e})", fr: "le modèle de réponses n'est pas prêt ({e})", de: "das Antwortmodell ist nicht bereit ({e})", pt: "o modelo de respostas não está pronto ({e})" },
  left: { it: "sinistro", en: "left", es: "izquierdo", fr: "gauche", de: "linke", pt: "esquerda" },
  right: { it: "destro", en: "right", es: "derecho", fr: "droite", de: "rechte", pt: "direita" },
} satisfies Record<string, T>;
const say = (k: keyof typeof S, l: Lang, v: Record<string, string | number> = {}) => S[k][l].replace(/\{(\w+)\}/g, (_, x) => String(v[x] ?? ""));

/** What is fine, and what is not: one sentence for Juno. */
export async function systemReport(l: Lang): Promise<{ answer: string; visual?: Visual; tags: string[] }> {
  const tags = ["sistema", "occhiali"];
  if (!source) return { answer: say("noSource", l), tags };
  const f = await source();
  const side = (s: "L" | "R") => say(s === "L" ? "left" : "right", l);
  const issues: string[] = [];
  if (!f.connected && !f.arms.L?.connected && !f.arms.R?.connected) issues.push(say("notConnected", l));
  else {
    for (const s of ["L", "R"] as const) if (!f.arms[s]?.connected) issues.push(say("armMissing", l, { s: side(s) }));
    const vl = f.arms.L?.version, vr = f.arms.R?.version;
    if (vl && vr && vl !== vr) issues.push(say("split", l, { l: vl, r: vr }));
    const v = vr ?? vl;
    if (v && f.os && v !== f.os) issues.push(say("oldOs", l, { g: v, o: f.os }));
    for (const s of ["L", "R"] as const) {
      const a = f.arms[s];
      if (!a?.connected) continue;
      if (a.safe) issues.push(say("safe", l, { s: side(s) }));
      if (a.touchErr) issues.push(say("touch", l, { s: side(s), e: a.touchErr }));
      if (a.panelOk === false) issues.push(say("panel", l, { s: side(s) }));
      if (a.battery != null && a.battery < 15) issues.push(say("battery", l, { s: side(s), p: a.battery }));
    }
  }
  const sp = missing("speech"), ch = missing("chat");
  if (sp) issues.push(say("speech", l, { e: sp }));
  if (ch) issues.push(say("chat", l, { e: ch }));
  // The batteries as rings, drawn.
  const rings: Visual = { kind: "rings", items: (["L", "R"] as const).filter(s => f.arms[s]?.battery != null).map(s => ({ label: s, value: f.arms[s]!.battery!, max: 100, unit: "%" })) };
  if (!issues.length) {
    const b = (["L", "R"] as const).map(s => f.arms[s]?.battery != null ? `${s} ${f.arms[s]!.battery}%` : "").filter(Boolean).join(", ");
    return { answer: say("allGood", l, { b, v: f.arms.R?.version ?? f.arms.L?.version ?? f.os, a: f.app }), visual: rings.items.length ? rings : undefined, tags };
  }
  // The problems as a list, one a line.
  const n = issues.length === 1 ? say("one", l) : say("many", l, { k: issues.length });
  return { answer: say("problems", l, { n, l: "" }).replace(/[:\s]+$/, ":"), visual: { kind: "list", items: issues.map(x => x[0].toUpperCase() + x.slice(1)) }, tags };
}
