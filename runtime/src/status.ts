// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * How glyphOS is doing, for Juno ("funziona tutto?", "ci sono problemi?"): the glasses (each arm
 * connected, its version, its battery, its touch bar, its panel), the app, what listens and what
 * answers. The platform says what it knows (`setStatusSource`: the phone app reads each arm's
 * diagnostics); Juno says what is fine, and what is not and how to fix it.
 */
import { hasWhisper, missing } from "./ai.ts";
import { config } from "./config.ts";
import type { Lang } from "./skills.ts";
import type { Visual } from "./visual.ts";

export interface ArmFacts {
  connected: boolean;
  version?: string;
  battery?: number; // %, or undefined
  touchErr?: number; // 0 fine
  panelOk?: boolean;
  safe?: boolean; // safe mode
  /** The arm's own numbers (DIAG), for the technical page. */
  tech?: ArmTech;
}
export interface ArmTech {
  panelId?: number; displayErr?: number; touchChip?: number; touches?: number; gestures?: number;
  imuErr?: number; uptimeS?: number; frames?: number; heapFreeKb?: number; linkMessages?: number;
  headUp?: boolean; screenOn?: boolean;
  /** Since 0.44: */
  frameMs?: number; synced?: boolean; rttMs?: number; intervalMs?: number; micLost?: number; micOn?: boolean; phoneLink?: boolean;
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
  allGood: { it: "Tutto regolare: occhiali connessi ({b}), glyphOS {v} sull'app e su entrambi i bracci; voce e risposte pronte.", en: "All fine: glasses connected ({b}), glyphOS {v} on the app and both arms; listening and answering ready.", es: "Todo en orden: gafas conectadas ({b}), glyphOS {v} en la app y en ambos brazos; voz y respuestas listas.", fr: "Tout va bien : lunettes connectées ({b}), glyphOS {v} sur l'app et les deux branches ; voix et réponses prêtes.", de: "Alles in Ordnung: Brille verbunden ({b}), glyphOS {v} in der App und auf beiden Bügeln; Sprache und Antworten bereit.", pt: "Tudo em ordem: óculos ligados ({b}), glyphOS {v} na app e nas duas hastes; voz e respostas prontas." },
  problems: { it: "Ho trovato {n}: {l}", en: "I found {n}: {l}", es: "He encontrado {n}: {l}", fr: "J'ai trouvé {n} : {l}", de: "Ich habe {n} gefunden: {l}", pt: "Encontrei {n}: {l}" },
  one: { it: "un problema", en: "one problem", es: "un problema", fr: "un problème", de: "ein Problem", pt: "um problema" },
  many: { it: "{k} problemi", en: "{k} problems", es: "{k} problemas", fr: "{k} problèmes", de: "{k} Probleme", pt: "{k} problemas" },
  noSource: { it: "Da qui non vedo lo stato degli occhiali: apra l'app glyphOS sul telefono.", en: "I can't see the glasses' state from here: open the glyphOS app on the phone.", es: "Desde aquí no veo el estado de las gafas: abra la app glyphOS en el teléfono.", fr: "D'ici je ne vois pas l'état des lunettes : ouvrez l'app glyphOS sur le téléphone.", de: "Von hier sehe ich den Zustand der Brille nicht: öffnen Sie die glyphOS-App am Telefon.", pt: "Daqui não vejo o estado dos óculos: abra a app glyphOS no telefone." },
  notConnected: { it: "gli occhiali non sono connessi (li connetta dall'app)", en: "the glasses aren't connected (connect them in the app)", es: "las gafas no están conectadas (conéctelas en la app)", fr: "les lunettes ne sont pas connectées (connectez-les dans l'app)", de: "die Brille ist nicht verbunden (in der App verbinden)", pt: "os óculos não estão ligados (ligue-os na app)" },
  armMissing: { it: "il braccio {s} non è connesso", en: "the {s} arm isn't connected", es: "el brazo {s} no está conectado", fr: "la branche {s} n'est pas connectée", de: "der {s} Bügel ist nicht verbunden", pt: "a haste {s} não está ligada" },
  oldOs: { it: "gli occhiali hanno glyphOS {g}, l'app è alla {o}: stessa versione per tutti e due (aggiorni dal Mac: scripts/ota.sh flash)", en: "the glasses run glyphOS {g}, the app is {o}: one version for both (update from the Mac: scripts/ota.sh flash)", es: "las gafas tienen glyphOS {g}, la app es para {o} (actualice desde el Mac: scripts/ota.sh flash)", fr: "les lunettes ont glyphOS {g}, l'app est faite pour {o} (mettez à jour depuis le Mac : scripts/ota.sh flash)", de: "die Brille hat glyphOS {g}, die App ist für {o} (vom Mac aktualisieren: scripts/ota.sh flash)", pt: "os óculos têm glyphOS {g}, a app é para {o} (atualize no Mac: scripts/ota.sh flash)" },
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
  // Everything about each arm, as a table: the technical page ("glasses info").
  const table = techTable(f, l, issues);
  if (!issues.length) {
    const b = (["L", "R"] as const).map(s => f.arms[s]?.battery != null ? `${s} ${f.arms[s]!.battery}%` : "").filter(Boolean).join(", ");
    return { answer: `${say("allGood", l, { b, v: f.arms.R?.version ?? f.arms.L?.version ?? f.os, a: f.app })} ${techLine(f, l)}`.trim(), visual: table, tags };
  }
  const n = issues.length === 1 ? say("one", l) : say("many", l, { k: issues.length });
  return { answer: `${say("problems", l, { n, l: issues.join("; ") })}. ${techLine(f, l)}`.trim(), visual: table, tags };
}

const num = (n: number, l: Lang) => n.toLocaleString(l, { maximumFractionDigits: 1 });

/** One sentence of numbers: how fast the lenses draw, the link, the microphone. */
/** Juno's technical words, in every language of the app: [it, en, es, fr, de, pt]. */
const W: Record<string, [string, string, string, string, string, string]> = {
  frame: ["un fotogramma in {v} ms", "a frame in {v} ms", "un fotograma en {v} ms", "une image en {v} ms", "ein Bild in {v} ms", "um fotograma em {v} ms"],
  bt: ["Bluetooth col telefono ogni {v} ms", "Bluetooth to the phone every {v} ms", "Bluetooth con el teléfono cada {v} ms", "Bluetooth avec le téléphone toutes les {v} ms", "Bluetooth zum Telefon alle {v} ms", "Bluetooth com o telefone a cada {v} ms"],
  sync: ["lenti sincronizzate ({v} ms)", "lenses in sync ({v} ms)", "lentes sincronizadas ({v} ms)", "verres synchronisés ({v} ms)", "Gläser synchron ({v} ms)", "lentes sincronizadas ({v} ms)"],
  nosync: ["lenti NON sincronizzate", "lenses NOT in sync", "lentes NO sincronizadas", "verres NON synchronisés", "Gläser NICHT synchron", "lentes NÃO sincronizadas"],
  audio: ["ultimo audio {v} s, perso {p}%", "last audio {v} s, {p}% lost", "último audio {v} s, perdido {p}%", "dernier audio {v} s, {p} % perdu", "letztes Audio {v} s, {p} % verloren", "último áudio {v} s, perdido {p}%"],
  numbers: ["In numeri", "In numbers", "En números", "En chiffres", "In Zahlen", "Em números"],
  yes: ["sì", "yes", "sí", "oui", "ja", "sim"],
  error: ["errore", "error", "error", "erreur", "Fehler", "erro"],
  touches: ["tocchi", "touches", "toques", "touchers", "Berührungen", "toques"],
  gestures: ["gesti", "gestures", "gestos", "gestes", "Gesten", "gestos"],
  lost: ["persi", "lost", "perdidos", "perdus", "verloren", "perdidos"],
  headup: ["testa su", "head up", "cabeza arriba", "tête levée", "Kopf hoch", "cabeça levantada"],
  Connected: ["Collegato", "Connected", "Conectado", "Connecté", "Verbunden", "Ligado"],
  Battery: ["Batteria", "Battery", "Batería", "Batterie", "Akku", "Bateria"],
  Touch: ["Barra touch", "Touch bar", "Barra táctil", "Barre tactile", "Touch-Leiste", "Barra tátil"],
  IMU: ["Sensore (IMU)", "Motion sensor", "Sensor (IMU)", "Capteur (IMU)", "Sensor (IMU)", "Sensor (IMU)"],
  Frame: ["Fotogramma", "Frame", "Fotograma", "Image", "Bild", "Fotograma"],
  Memory: ["Memoria libera", "Free memory", "Memoria libre", "Mémoire libre", "Freier Speicher", "Memória livre"],
  Up: ["Acceso da", "Up for", "Encendido", "Allumé depuis", "Laufzeit", "Ligado há"],
  Messages: ["Messaggi", "Messages", "Mensajes", "Messages", "Nachrichten", "Mensagens"],
  Sync: ["Lenti in sync", "Lenses in sync", "Lentes sincronizadas", "Verres synchronisés", "Gläser synchron", "Lentes sincronizadas"],
  Mic: ["Microfono", "Microphone", "Micrófono", "Micro", "Mikrofon", "Microfone"],
  Screen: ["Schermo", "Screen", "Pantalla", "Écran", "Bildschirm", "Ecrã"],
  Problems: ["Problemi", "Problems", "Problemas", "Problèmes", "Probleme", "Problemas"],
  Left: ["Sinistro", "Left", "Izquierdo", "Gauche", "Links", "Esquerda"],
  Right: ["Destro", "Right", "Derecho", "Droite", "Rechts", "Direita"],
};
const ORDER: Lang[] = ["it", "en", "es", "fr", "de", "pt"];
/** One of Juno's words in language `l`, with {v}, {p} filled. */
export function word(key: string, l: Lang, v: Record<string, string | number> = {}): string {
  const w = W[key]?.[Math.max(0, ORDER.indexOf(l))] ?? key;
  return w.replace(/\{(\w+)\}/g, (_, x) => String(v[x] ?? ""));
}

/** One sentence of numbers: how fast the lenses draw, the link, the microphone. */
function techLine(f: StatusFacts, l: Lang): string {
  const r = f.arms.R?.tech;
  if (!r) return "";
  const parts: string[] = [];
  if (r.frameMs != null) parts.push(word("frame", l, { v: num(r.frameMs, l) }));
  if (r.intervalMs) parts.push(word("bt", l, { v: num(r.intervalMs, l) }));
  if (r.synced != null) parts.push(r.synced ? word("sync", l, { v: r.rttMs ?? "?" }) : word("nosync", l));
  if (lastAudio.at) parts.push(word("audio", l, { v: num(lastAudio.seconds, l), p: lastAudio.lostPct }));
  return parts.length ? `${word("numbers", l)}: ${parts.join(", ")}.` : "";
}

function techTable(f: StatusFacts, l: Lang, issues: string[]): Visual {
  const L = f.arms.L, R = f.arms.R;
  const yes = word("yes", l), no = "no", none = "—", err = word("error", l);
  const hex = (n?: number) => n == null ? none : `0x${n.toString(16).toUpperCase()}`;
  const time = (s?: number) => s == null ? none : s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : `${Math.floor(s / 60)} min`;
  const row = (key: string, get: (a: ArmFacts) => string): string[] => [word(key, l), L?.connected ? get(L) : none, R?.connected ? get(R) : none];
  const rows: string[][] = [
    row("Connected", a => (a.tech?.phoneLink ?? a.connected) ? yes : no),
    row("glyphOS", a => `${a.version ?? "?"}${a.safe ? " SAFE" : ""}`),
    row("Battery", a => a.battery != null ? `${a.battery}%` : none),
    row("Display", a => a.panelOk === false ? `${err} ${a.tech?.displayErr ?? ""} ${hex(a.tech?.panelId)}` : `ok ${hex(a.tech?.panelId)}`),
    row("Touch", a => `${a.touchErr ? `${err} ${a.touchErr}` : "ok"} · ${a.tech?.touches ?? "?"} ${word("touches", l)} · ${a.tech?.gestures ?? "?"} ${word("gestures", l)}`),
    row("IMU", a => a.tech?.imuErr ? `${err} ${a.tech.imuErr}` : "ok"),
    row("Frame", a => a.tech?.frameMs != null ? `${num(a.tech.frameMs, l)} ms · ${a.tech.frames ?? "?"}` : none),
    row("Memory", a => a.tech?.heapFreeKb != null ? `${a.tech.heapFreeKb} KB` : none),
    row("Up", a => time(a.tech?.uptimeS)),
    row("Messages", a => String(a.tech?.linkMessages ?? none)),
    row("Bluetooth", a => a.tech?.intervalMs ? `${num(a.tech.intervalMs, l)} ms` : none),
    row("Sync", a => a.tech?.synced == null ? none : `${a.tech.synced ? yes : no}${a.tech.rttMs ? ` · ${a.tech.rttMs} ms` : ""}`),
    row("Mic", a => a.tech?.micOn == null ? none : `${a.tech.micOn ? "on" : "off"} · ${word("lost", l)} ${a.tech.micLost ?? 0}`),
    row("Screen", a => a.tech?.screenOn == null ? none : `${a.tech.screenOn ? "on" : "off"}${a.tech.headUp ? ` · ${word("headup", l)}` : ""}`),
  ];
  rows.push(["App", `glyphOS ${f.app}`, ""]);
  if (issues.length) rows.unshift([word("Problems", l), String(issues.length), ""]);
  // No title: four rows a page on the lenses instead of three.
  return { kind: "table", columns: ["", word("Left", l), word("Right", l)], rows };
}

// ── for Juno's context, and the microphone's questions ───────────────────────

/** The last listening: how much audio came from the glasses, how much was lost on the way. */
export const lastAudio = { seconds: 0, lostPct: 0, at: 0 };

let kept: { at: number; f: StatusFacts | null } = { at: 0, f: null };
let asking: Promise<StatusFacts | null> | null = null;
/**
 * The glasses and the app as they are now (asked again at most every 15 s). An answer never
 * waits on the arms more than a moment: past 0.3 s it goes with what was known before, and the
 * arms' reply is kept for the next one.
 */
export async function currentFacts(): Promise<StatusFacts | null> {
  if (!source) return null;
  if (Date.now() - kept.at < 15_000) return kept.f;
  asking ??= source().catch(() => null).then(f => { kept = { at: Date.now(), f }; asking = null; return f; });
  return Promise.race([asking, new Promise<StatusFacts | null>(r => setTimeout(() => r(kept.f), 300))]);
}

/** Who listens and who answers, in words. */
export function engines(): { speech: string; chat: string } {
  const a = config().ai;
  const speech = { device: hasWhisper() ? "Whisper large-v3-turbo running on the phone itself (glyphOS's own recognizer, every language, offline)" : "nothing yet: Whisper, glyphOS's own recognizer, is not downloaded (Settings → Juno's resources → Transcription model)", local: `Whisper on the user's computer (${a.speech.url ?? ""})`, openai: "OpenAI's Whisper (cloud)" }[a.speech.provider];
  const chat = { device: "the language model on the phone itself (offline)", local: `a model on the user's computer (${a.chat.model ?? "Ollama"}, ${a.chat.url ?? ""})`, openai: `OpenAI (${a.chat.model ?? "gpt-4o-mini"})`, anthropic: `Anthropic Claude (${a.chat.model ?? "claude-haiku"})`, deepseek: "DeepSeek" }[a.chat.provider];
  return { speech, chat };
}

const MIC: Partial<Record<Lang, { intro: string; tips: string[] }>> = {
  it: { intro: "Il microfono è quello del braccio destro degli occhiali; la voce la riconosce {e}. Per sentirla bene:", tips: [
    "Tenga premuta la barra e parli pure subito: il microfono registra dal momento in cui tocca la barra",
    "Mentre parla, nel riquadro in basso vede cosa sto sentendo: se è sbagliato, il problema è il riconoscimento",
    "Lasci la barra solo a frase finita; un tocco breve invece mi lascia in ascolto finché fa una pausa",
    "Whisper deve essere scaricato: app glyphOS → Impostazioni → Risorse di Juno → Modello di trascrizione → Scarica (632 MB)",
    "Mi scriva la stessa domanda nella pagina Juno dell'app: se lì rispondo bene, è la voce e non la domanda",
    "Chieda «funziona tutto?»: le dico se il braccio destro e l'app sono a posto",
  ] },
  en: { intro: "The microphone is the right arm's; your voice is recognized by {e}. To be heard well:", tips: [
    "Hold the bar and speak at once: the microphone records from the moment you touch it",
    "While you speak, the panel shows what I hear: if it is wrong, recognition is the problem",
    "Let go only when you have finished; a short press instead leaves me listening until you pause",
    "Whisper must be downloaded: glyphOS app → Settings → Juno's resources → Transcription model → Download (632 MB)",
    "Type the same question in the app's Juno page: if I answer well there, it is the voice, not the question",
    "Ask \"is everything working?\": I'll tell you if the right arm and the app are fine",
  ] },
  es: { intro: "El micrófono es el del brazo derecho de las gafas; su voz la reconoce {e}. Para oírle bien:", tips: [
    "Mantenga pulsada la barra y hable enseguida: el micrófono graba desde que toca la barra",
    "Mientras habla, el panel de abajo muestra lo que oigo: si está mal, el problema es el reconocimiento",
    "Suelte la barra solo al terminar la frase; un toque breve me deja escuchando hasta que haga una pausa",
    "Whisper debe estar descargado: app glyphOS → Ajustes → Recursos de Juno → Modelo de transcripción → Descargar (632 MB)",
    "Escríbame la misma pregunta en la página Juno de la app: si ahí respondo bien, es la voz y no la pregunta",
    "Pregunte «¿funciona todo?»: le digo si el brazo derecho y la app están bien",
  ] },
  fr: { intro: "Le micro est celui de la branche droite des lunettes ; votre voix est reconnue par {e}. Pour bien vous entendre :", tips: [
    "Maintenez la barre et parlez tout de suite : le micro enregistre dès que vous la touchez",
    "Pendant que vous parlez, le panneau du bas montre ce que j'entends : si c'est faux, c'est la reconnaissance",
    "Lâchez la barre seulement à la fin de la phrase ; un toucher bref me laisse à l'écoute jusqu'à une pause",
    "Whisper doit être téléchargé : app glyphOS → Réglages → Ressources de Juno → Modèle de transcription → Télécharger (632 Mo)",
    "Écrivez-moi la même question dans la page Juno de l'app : si j'y réponds bien, c'est la voix, pas la question",
    "Demandez « tout fonctionne ? » : je vous dis si la branche droite et l'app vont bien",
  ] },
  de: { intro: "Das Mikrofon ist das des rechten Bügels; Ihre Stimme erkennt {e}. Damit ich Sie gut höre:", tips: [
    "Halten Sie die Leiste und sprechen Sie gleich: das Mikrofon nimmt ab der Berührung auf",
    "Während Sie sprechen, zeigt das Feld unten, was ich höre: ist es falsch, liegt es an der Erkennung",
    "Lassen Sie die Leiste erst am Satzende los; kurzes Tippen lässt mich zuhören, bis Sie eine Pause machen",
    "Whisper muss geladen sein: glyphOS-App → Einstellungen → Junos Ressourcen → Transkriptionsmodell → Laden (632 MB)",
    "Schreiben Sie dieselbe Frage auf der Juno-Seite der App: antworte ich dort richtig, liegt es an der Stimme",
    "Fragen Sie „funktioniert alles?“: ich sage Ihnen, ob der rechte Bügel und die App in Ordnung sind",
  ] },
  pt: { intro: "O microfone é o da haste direita dos óculos; a sua voz é reconhecida por {e}. Para o ouvir bem:", tips: [
    "Mantenha a barra premida e fale logo: o microfone grava desde que toca na barra",
    "Enquanto fala, o painel em baixo mostra o que ouço: se estiver errado, o problema é o reconhecimento",
    "Largue a barra só no fim da frase; um toque curto deixa-me a ouvir até fazer uma pausa",
    "O Whisper tem de estar descarregado: app glyphOS → Ajustes → Recursos da Juno → Modelo de transcrição → Descarregar (632 MB)",
    "Escreva-me a mesma pergunta na página Juno da app: se aí respondo bem, é a voz e não a pergunta",
    "Pergunte «está tudo a funcionar?»: digo-lhe se a haste direita e a app estão bem",
  ] },
};
const MIC_WORDS = /\b(microfono|non (mi )?senti|senti male|mi senti male|non (mi )?capisci|capisci male|riconoscimento vocale|non sente|non capisce (quello che|cosa) dico|microphone|can't hear|cannot hear|don't understand what i say|speech recognition|micrófono|no me oyes|no me entiendes|reconocimiento de voz|micro|tu ne m'entends pas|vous ne m'entendez pas|reconnaissance vocale|mikrofon|hörst du mich nicht|hören sie mich nicht|spracherkennung|microfone|não me ouves|não me ouve|reconhecimento de voz)\b/i;

/** "Come mai non senti bene?": what the microphone is, and what to do, in glyphOS's own terms. */
export function micHelp(question: string, l: Lang): { answer: string; visual: Visual; tags: string[] } | null {
  if (!MIC_WORDS.test(question)) return null;
  const m = MIC[l] ?? MIC.en!;
  const e = config().ai.speech.provider === "device" ? "Whisper" : config().ai.speech.provider === "local" ? "Whisper" : "OpenAI Whisper";
  let answer = m.intro.replace("{e}", e);
  if (lastAudio.at && Date.now() - lastAudio.at < 3600_000) {
    const v = { v: num(lastAudio.seconds, l), p: lastAudio.lostPct };
    const got = ["L'ultima volta mi sono arrivati {v} s di audio", "Last time {v} s of audio reached me", "La última vez me llegaron {v} s de audio", "La dernière fois, {v} s d'audio me sont arrivées", "Zuletzt kamen {v} s Audio bei mir an", "Da última vez chegaram-me {v} s de áudio"];
    const lost = [", ma il {p}% si è perso per strada (Bluetooth): ecco perché capisco a pezzi. ", ", but {p}% was lost on the way (Bluetooth): that is why I hear in pieces. ", ", pero el {p}% se perdió por el camino (Bluetooth): por eso entiendo a trozos. ", ", mais {p} % s'est perdu en route (Bluetooth) : voilà pourquoi j'entends par morceaux. ", ", aber {p} % gingen unterwegs verloren (Bluetooth): deshalb höre ich nur Stücke. ", ", mas {p}% perdeu-se pelo caminho (Bluetooth): por isso ouço aos bocados. "];
    const none = [", senza perdite. ", ", none lost. ", ", sin pérdidas. ", ", sans perte. ", ", ohne Verluste. ", ", sem perdas. "];
    const k = Math.max(0, ORDER.indexOf(l));
    const fill = (t: string) => t.replace(/\{(\w+)\}/g, (_, x) => String((v as Record<string, string | number>)[x]));
    answer = `${fill(got[k])}${fill(lastAudio.lostPct >= 5 ? lost[k] : none[k])}${answer}`;
  }
  return { answer, visual: { kind: "list", items: m.tips }, tags: ["microfono", "sistema"] };
}
