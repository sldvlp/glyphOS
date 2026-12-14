// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * What Juno does in glyphOS beyond answering: the stocks it follows, the news feeds, the
 * Dashboard's widgets, a company's numbers and who it is, a mail drafted, the web searched.
 * By the words (jarvis.ts calls `skill` before any model), and as tools for the model when the
 * words were not these (`skillTools`).
 */
import type { Tool } from "./ai.ts";
import { chat, missing } from "./ai.ts";
import { config, updateConfig, type DashPlace } from "./config.ts";
import { about, findSymbol, findSymbols } from "./company.ts";
import { headlines, KNOWN_FEEDS, newsFeeds, topicFeed, type Feed } from "./news.ts";
import { amount, money, pct, price, quote, shortName } from "./stocks.ts";
import { setIntent } from "./intent.ts";
import { platform } from "./platform.ts";
import { findCity } from "./places.ts";
import { webSearch } from "./tools.ts";
import type { Visual } from "./visual.ts";

export type Lang = "it" | "en" | "es" | "fr" | "de" | "pt";
export interface SkillDone { answer: string; open?: string; link?: { label: string; url: string }; visual?: Visual; tags?: string[] }
/** A mail drafted through a model's tool: its button, for the answer that follows. */
export const drafted: { link: SkillDone["link"] | null } = { link: null };

/**
 * What Juno asked before doing it ("La apro in Mail?"): nothing that leaves the glasses (a mail, a
 * message) happens without a yes. jarvis.ts runs it on a yes, drops it on a no.
 */
export const confirm: { ask: string; run: () => Promise<SkillDone>; at: number } | { ask: null; run: null; at: number } = { ask: null, run: null, at: 0 };
export function awaiting(): boolean { return !!confirm.run && Date.now() - confirm.at < 120_000; }
/** Nothing that leaves the glasses is done on the model's word alone: armed here, and only the
 *  user's own yes runs it (jarvis.ts takes the yes or the no before the model sees the words).
 *  It opened the phone's Maps for a theatre, by public transport, to a question about the weather. */
export function askFirst(what: string, run: () => Promise<SkillDone>): void {
  Object.assign(confirm, { ask: what, at: Date.now(), run });
}

export async function confirmed(yes: boolean, l: Lang): Promise<SkillDone> {
  const run = confirm.run;
  Object.assign(confirm, { ask: null, run: null, at: 0 });
  if (!yes || !run) return { answer: say("dropped", l) };
  return run();
}

type Say = Record<Lang, string>;
const S = {
  stockAdded: { it: "Aggiunto {n} ({s}) alla Borsa.", en: "Added {n} ({s}) to Stocks.", es: "Añadido {n} ({s}) a Bolsa.", fr: "{n} ({s}) ajouté à la Bourse.", de: "{n} ({s}) zu Aktien hinzugefügt.", pt: "Adicionei {n} ({s}) à Bolsa." },
  stockThere: { it: "{n} ({s}) è già nella Borsa.", en: "{n} ({s}) is already in Stocks.", es: "{n} ({s}) ya está en Bolsa.", fr: "{n} ({s}) est déjà dans la Bourse.", de: "{n} ({s}) ist schon in Aktien.", pt: "{n} ({s}) já está na Bolsa." },
  stockRemoved: { it: "Tolto {s} dalla Borsa.", en: "Removed {s} from Stocks.", es: "Quitado {s} de Bolsa.", fr: "{s} retiré de la Bourse.", de: "{s} aus Aktien entfernt.", pt: "Tirei {s} da Bolsa." },
  stockNotThere: { it: "{n} non è nella sua Borsa.", en: "{n} isn't in your Stocks.", es: "{n} no está en tu Bolsa.", fr: "{n} n'est pas dans ta Bourse.", de: "{n} ist nicht in deinen Aktien.", pt: "{n} não está na tua Bolsa." },
  noSymbol: { it: "Non trovo un titolo per «{n}».", en: "I can't find a stock for \"{n}\".", es: "No encuentro un valor para «{n}».", fr: "Je ne trouve pas de titre pour « {n} ».", de: "Keine Aktie für „{n}“ gefunden.", pt: "Não encontro uma ação para «{n}»." },
  quote: { it: "{n} ({s}): {p}, {c} oggi.", en: "{n} ({s}): {p}, {c} today.", es: "{n} ({s}): {p}, {c} hoy.", fr: "{n} ({s}) : {p}, {c} aujourd'hui.", de: "{n} ({s}): {p}, {c} heute.", pt: "{n} ({s}): {p}, {c} hoje." },
  range: { it: "Oggi tra {a} e {b}; in un anno tra {c} e {d}.", en: "Today {a} to {b}; over a year {c} to {d}.", es: "Hoy entre {a} y {b}; en un año entre {c} y {d}.", fr: "Aujourd'hui entre {a} et {b} ; sur un an entre {c} et {d}.", de: "Heute {a} bis {b}; im Jahr {c} bis {d}.", pt: "Hoje entre {a} e {b}; num ano entre {c} e {d}." },
  feedAdded: { it: "Aggiunto {f} alle Notizie.", en: "Added {f} to News.", es: "Añadido {f} a Noticias.", fr: "{f} ajouté aux Actualités.", de: "{f} zu Nachrichten hinzugefügt.", pt: "Adicionei {f} às Notícias." },
  feedThere: { it: "{f} è già nelle Notizie.", en: "{f} is already in News.", es: "{f} ya está en Noticias.", fr: "{f} est déjà dans les Actualités.", de: "{f} ist schon in Nachrichten.", pt: "{f} já está nas Notícias." },
  feedRemoved: { it: "Tolto {f} dalle Notizie.", en: "Removed {f} from News.", es: "Quitado {f} de Noticias.", fr: "{f} retiré des Actualités.", de: "{f} aus Nachrichten entfernt.", pt: "Tirei {f} das Notícias." },
  feedNotThere: { it: "Non ha un feed «{f}» nelle Notizie.", en: "There's no \"{f}\" feed in News.", es: "No tienes un feed «{f}» en Noticias.", fr: "Pas de flux « {f} » dans les Actualités.", de: "Kein Feed „{f}“ in Nachrichten.", pt: "Não tens um feed «{f}» nas Notícias." },
  newsOn: { it: "Notizie su {t}: {l}", en: "News on {t}: {l}", es: "Noticias sobre {t}: {l}", fr: "Actualités sur {t} : {l}", de: "Nachrichten zu {t}: {l}", pt: "Notícias sobre {t}: {l}" },
  noNews: { it: "Nessuna notizia su {t}.", en: "No news on {t}.", es: "No hay noticias sobre {t}.", fr: "Aucune actualité sur {t}.", de: "Keine Nachrichten zu {t}.", pt: "Sem notícias sobre {t}." },
  dashAdded: { it: "Ho messo {w} nella Home.", en: "{w} is on the Dashboard now.", es: "He puesto {w} en el Dashboard.", fr: "{w} est sur le Dashboard.", de: "{w} ist jetzt auf dem Dashboard.", pt: "Pus {w} no Dashboard." },
  dashThere: { it: "{w} è già nella Home.", en: "{w} is already on the Dashboard.", es: "{w} ya está en el Dashboard.", fr: "{w} est déjà sur le Dashboard.", de: "{w} ist schon auf dem Dashboard.", pt: "{w} já está no Dashboard." },
  dashReplaced: { it: "Ho messo {w} al posto {o} nella Home.", en: "{w} is on the Dashboard now, in place of {o}.", es: "He puesto {w} en lugar {o} en el Dashboard.", fr: "{w} est sur le Dashboard, à la place {o}.", de: "{w} ist jetzt auf dem Dashboard, statt {o}.", pt: "Pus {w} no lugar {o} no Dashboard." },
  dashRemoved: { it: "Ho tolto {w} dalla Home.", en: "Took {w} off the Dashboard.", es: "He quitado {w} del Dashboard.", fr: "{w} retiré du Dashboard.", de: "{w} vom Dashboard genommen.", pt: "Tirei {w} do Dashboard." },
  dashNotThere: { it: "{w} non è nella Home.", en: "{w} isn't on the Dashboard.", es: "{w} no está en el Dashboard.", fr: "{w} n'est pas sur le Dashboard.", de: "{w} ist nicht auf dem Dashboard.", pt: "{w} não está no Dashboard." },
  strip: { it: "In basso ora scorre: {w}.", en: "The bottom strip now shows: {w}.", es: "Abajo ahora pasa: {w}.", fr: "En bas défile maintenant : {w}.", de: "Unten läuft jetzt: {w}.", pt: "Em baixo passa agora: {w}." },
  chartSet: { it: "Il grafico della Home ora è {s}.", en: "The Dashboard's chart is {s} now.", es: "El gráfico del Dashboard ahora es {s}.", fr: "Le graphique du Dashboard est maintenant {s}.", de: "Das Diagramm auf dem Dashboard ist jetzt {s}.", pt: "O gráfico do Dashboard agora é {s}." },
  city: { it: "Il meteo ora è per {p}.", en: "The weather is for {p} now.", es: "El tiempo ahora es de {p}.", fr: "La météo est maintenant pour {p}.", de: "Das Wetter gilt jetzt für {p}.", pt: "O tempo agora é de {p}." },
  noCity: { it: "Non trovo la città {p}.", en: "I can't find the city {p}.", es: "No encuentro la ciudad {p}.", fr: "Je ne trouve pas la ville {p}.", de: "Die Stadt {p} finde ich nicht.", pt: "Não encontro a cidade {p}." },
  mail: { it: "Ho preparato la mail{t}: sul telefono tocchi «Apri in Mail», la controlli e la invii.", en: "Mail drafted{t}: on the phone, \"Open in Mail\", check it and send.", es: "Correo preparado{t}: en el teléfono, «Abrir en Mail», revísalo y envía.", fr: "Mail préparé{t} : sur le téléphone, « Ouvrir dans Mail », vérifie et envoie.", de: "Mail vorbereitet{t}: am Telefon „In Mail öffnen“, prüfen und senden.", pt: "Mail preparado{t}: no telefone, «Abrir no Mail», revê e envia." },
  mailTo: { it: " per {w}", en: " to {w}", es: " para {w}", fr: " pour {w}", de: " an {w}", pt: " para {w}" },
  mailAsk: { it: "Ho preparato la mail{t}: «{s}». Vuole che la apra in Mail per controllarla e inviarla?", en: "Mail drafted{t}: \"{s}\". Shall I open it in Mail for you to check and send?", es: "Correo preparado{t}: «{s}». ¿Lo abro en Mail para revisarlo y enviarlo?", fr: "Mail préparé{t} : « {s} ». Je l'ouvre dans Mail pour que vous le vérifiiez et l'envoyiez ?", de: "Mail vorbereitet{t}: „{s}“. Soll ich sie in Mail öffnen, zum Prüfen und Senden?", pt: "Mail preparado{t}: «{s}». Abro-o no Mail para o rever e enviar?" },
  mailOpen: { it: "La apro in Mail sul telefono: la controlli e la invii.", en: "Opening it in Mail on the phone: check it and send it.", es: "Lo abro en Mail en el teléfono: revíselo y envíelo.", fr: "Je l'ouvre dans Mail sur le téléphone : vérifiez-le et envoyez-le.", de: "Ich öffne sie in Mail am Telefon: prüfen und senden.", pt: "Abro-o no Mail no telefone: reveja e envie." },
  dropped: { it: "Va bene, non faccio niente.", en: "OK, I won't do anything.", es: "De acuerdo, no hago nada.", fr: "D'accord, je ne fais rien.", de: "In Ordnung, ich mache nichts.", pt: "Está bem, não faço nada." },
  openMail: { it: "Apri in Mail", en: "Open in Mail", es: "Abrir en Mail", fr: "Ouvrir dans Mail", de: "In Mail öffnen", pt: "Abrir no Mail" },
  found: { it: "Dal web: {l}", en: "From the web: {l}", es: "De la web: {l}", fr: "Sur le web : {l}", de: "Aus dem Web: {l}", pt: "Da web: {l}" },
  nothingFound: { it: "Non ho trovato nulla su {q}.", en: "I found nothing on {q}.", es: "No encontré nada sobre {q}.", fr: "Je n'ai rien trouvé sur {q}.", de: "Nichts gefunden zu {q}.", pt: "Não encontrei nada sobre {q}." },
} satisfies Record<string, Say>;

const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ""));
const say = (k: keyof typeof S, l: Lang, v: Record<string, string | number> = {}) => fill(S[k][l], v);

const WIDGETS: Record<string, Partial<Record<Lang, string>>> = {
  weather: { it: "il meteo", en: "the weather", es: "el tiempo", fr: "la météo", de: "das Wetter", pt: "o tempo" },
  stocks: { it: "la borsa", en: "the stocks", es: "la bolsa", fr: "la bourse", de: "die Aktien", pt: "a bolsa" },
  news: { it: "le notizie", en: "the news", es: "las noticias", fr: "les actualités", de: "die Nachrichten", pt: "as notícias" },
  calendar: { it: "il calendario", en: "the calendar", es: "el calendario", fr: "le calendrier", de: "den Kalender", pt: "o calendário" },
  notifications: { it: "le notifiche", en: "the notifications", es: "las notificaciones", fr: "les notifications", de: "die Mitteilungen", pt: "as notificações" },
  chart: { it: "il grafico", en: "the chart", es: "el gráfico", fr: "le graphique", de: "das Diagramm", pt: "o gráfico" },
  clock: { it: "l'orologio", en: "the clock", es: "el reloj", fr: "l'horloge", de: "die Uhr", pt: "o relógio" },
};
const widgetName = (k: string, l: Lang) => WIDGETS[k]?.[l] ?? k;
/** "of" + the name, as the language joins them: "delle notifiche", "del tiempo", "de la météo", "do tempo". */
function ofThe(name: string, l: Lang): string {
  const join: Partial<Record<Lang, [RegExp, string][]>> = {
    it: [[/^il /, "del "], [/^lo /, "dello "], [/^la /, "della "], [/^l'/, "dell'"], [/^i /, "dei "], [/^gli /, "degli "], [/^le /, "delle "]],
    es: [[/^el /, "del "]], fr: [[/^le /, "du "], [/^les /, "des "]], pt: [[/^o /, "do "], [/^a /, "da "], [/^os /, "dos "], [/^as /, "das "]],
  };
  for (const [re, to] of join[l] ?? []) if (re.test(name)) return name.replace(re, to);
  return l === "en" || l === "de" ? name : `${l === "it" ? "di" : "de"} ${name}`;
}
const WIDGET_WORDS: [RegExp, string][] = [
  [/\b(meteo|tempo|weather|tiempo|météo|wetter|clima)\b/, "weather"],
  [/\b(grafico|chart|gráfico|graphique|diagramm)\b/, "chart"],
  [/\b(borsa|azioni|titoli|stocks?|bolsa|bourse|aktien|ações)\b/, "stocks"],
  [/\b(notizie|news|noticias|actualités|nachrichten|notícias)\b/, "news"],
  [/\b(calendario|agenda|eventi|appuntamenti|calendar|events|calendrier|kalender|termine)\b/, "calendar"],
  [/\b(notifiche|notifications?|notificaciones|mitteilungen|notificações)\b/, "notifications"],
  [/\b(orologio|ora|clock|reloj|horloge|uhr|relógio)\b/, "clock"],
];
const DASH = /\b(dashboard|home|schermata (principale|iniziale)|inicio|accueil|startseite|início|pagina principale)\b/;
const STRIP = /\b(striscia|in basso|sotto|ticker|nastro|barra in basso|bottom strip|strip|at the bottom|abajo|en bas|unten|em baixo)\b/;
const STOCKS = /\b(borsa|azioni|titoli|watchlist|portafoglio|stocks?|bolsa|bourse|aktien|ações|acciones)\b/;
const NEWS = /\b(notizie|news|noticias|actualités|nachrichten|notícias|feed|feeds|rss)\b/;
const ADD = /^(?:aggiungi|aggiungimi|metti|mettimi|inserisci|segui|aggiungere|add|put|follow|track|show|añade|agrega|pon|ajoute|mets|suis|füge|fuge|setze|zeig|adiciona|põe|poe|segue)\b/;
const REMOVE = /^(?:togli|toglimi|rimuovi|elimina|leva|cancella|nascondi|smetti di seguire|non seguire più|remove|delete|drop|hide|unfollow|quita|elimina|oculta|retire|enlève|supprime|cache|entferne|lösche|losche|nimm|versteck|tira|remove|esconde)\b/;
/** What is said after the verb, without articles and the place ("Apple", "il Post"). */
const ART = /^(?:il|lo|la|le|i|gli|l'|un|una|uno|the|a|an|el|los|las|le|les|der|die|das|den|o|os|as|anche|pure|also|too)\s+/i;
const trimArt = (s: string) => { let t = s.trim(); for (let i = 0; i < 3; i++) t = t.replace(ART, ""); return t.replace(/[.?!]+$/, "").trim(); };
const TAIL = /\s+(?:alla|alle|ai|agli|al|nella|nelle|nei|negli|nel|in|tra|fra|dalla|dalle|dai|dagli|dal|da|to|into|on|in|from|off|a la|a los|al|en|de la|de los|del|de|à|au|aux|dans|du|des|zu|zum|zur|in|aus|von|vom|à|ao|aos|na|nas|no|nos|da|das|do|dos)\s+(?:mia |mie |miei |mio |my |mi |mis |ma |mes |mein |meine |minha |minhas |meu |meus )?(?:la |le |il |the |el |la |les |die |den |a |as )?(?:borsa|azioni|titoli|watchlist|portafoglio|lista|stocks?|bolsa|bourse|aktien|ações|acciones|notizie|news|noticias|actualités|nachrichten|notícias|feed|feeds|rss|dashboard|home|schermata principale|inicio|accueil|startseite|início)\b.*$/i;

/** A word of the name in what was found ("nvidia" in "NVIDIA Corporation"): the right company. */
function sameName(asked: string, f: { symbol: string; name: string }): boolean {
  const a = asked.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, " ").split(/\s+/).filter(w => w.length > 1);
  const hay = `${f.symbol} ${f.name}`.toLowerCase();
  return a.length > 0 && a.some(w => hay.includes(w));
}

// ── stocks ───────────────────────────────────────────────────────────────────

export async function addStock(name: string, l: Lang): Promise<SkillDone> {
  const f = await findSymbol(name);
  if (!f || !sameName(name, f)) return { answer: say("noSymbol", l, { n: name }) };
  const list = config().stocks;
  if (list.includes(f.symbol)) return { answer: say("stockThere", l, { n: f.name, s: f.symbol }) };
  await updateConfig({ stocks: [...list, f.symbol] });
  return { answer: say("stockAdded", l, { n: f.name, s: f.symbol }) };
}

export async function removeStock(name: string, l: Lang): Promise<SkillDone> {
  const list = config().stocks;
  const n = name.toLowerCase();
  let sym = list.find(s => s.toLowerCase() === n || shortName(s).toLowerCase() === n);
  if (!sym) {
    // By the company's name: the quotes already fetched know it, the search the rest.
    for (const s of list) {
      const q = await quote(s).catch(() => null);
      if (q?.longName?.toLowerCase().includes(n)) { sym = s; break; }
    }
  }
  if (!sym) {
    const f = await findSymbol(name).catch(() => null);
    if (f && list.includes(f.symbol)) sym = f.symbol;
  }
  if (!sym) return { answer: say("stockNotThere", l, { n: name }) };
  await updateConfig({ stocks: list.filter(s => s !== sym), stocksShown: (config().stocksShown ?? []).filter(s => s !== sym) });
  return { answer: say("stockRemoved", l, { s: shortName(sym) }) };
}

/** A company's price today, its ranges, and who it is. */
export async function companyFacts(name: string, l: Lang, withAbout = true): Promise<SkillDone | null> {
  const n = name.toLowerCase();
  const own = config().stocks.find(s => s.toLowerCase() === n || shortName(s).toLowerCase() === n);
  const f = own ? { symbol: own, name: own } : await findSymbol(name);
  if (!f || (!own && !sameName(name, f))) return null;
  const q = await quote(f.symbol);
  let answer = say("quote", l, { n: q.longName ?? f.name, s: shortName(f.symbol), p: money(q), c: pct(q.change) });
  if (q.dayLow != null && q.dayHigh != null && q.yearLow != null && q.yearHigh != null) {
    answer += " " + say("range", l, { a: price(q.dayLow), b: price(q.dayHigh), c: price(q.yearLow), d: price(q.yearHigh) });
  }
  if (withAbout) {
    const a = await about(f.symbol, l, q.longName).catch(() => null);
    if (a?.summary) answer += " " + a.summary;
  }
  if (config().stocks.includes(f.symbol)) setIntent("Stocks", { symbol: f.symbol, view: "info" });
  // Its last five days, drawn.
  const visual: Visual | undefined = q.points.length > 1
    ? { kind: "line", title: `${q.longName ?? f.name} · ${money(q)} ${pct(q.change)}`, points: q.points, from: { it: "5 giorni fa", en: "5 days ago", es: "hace 5 días", fr: "il y a 5 jours", de: "vor 5 Tagen", pt: "há 5 dias" }[l], to: { it: "oggi", en: "today", es: "hoy", fr: "aujourd'hui", de: "heute", pt: "hoje" }[l] }
    : undefined;
  return { answer, visual, tags: ["borsa", shortName(f.symbol).toLowerCase(), (q.longName ?? f.name).toLowerCase()] };
}

// ── news ─────────────────────────────────────────────────────────────────────

function knownFeed(name: string): Feed | null {
  const n = name.toLowerCase().replace(/^(?:il |la |the |le )/, "");
  if (/^https?:\/\//.test(name)) return { url: name, source: new URL(name).hostname.replace(/^www\./, "") };
  const k = KNOWN_FEEDS.find(([short, , full]) => short.toLowerCase() === n || full.toLowerCase() === n ||
    full.toLowerCase().includes(n) || n.includes(short.toLowerCase()));
  return k ? { url: k[1], source: k[2] } : null;
}

export async function addFeed(name: string, l: Lang): Promise<SkillDone> {
  // A paper by its name, an address, or else a topic: its news (Google News).
  const feed = knownFeed(name) ?? topicFeed(name, l);
  const feeds = config().newsFeeds ?? [];
  if (newsFeeds().some(f => f.url === feed.url)) return { answer: say("feedThere", l, { f: feed.source }) };
  await updateConfig({ newsFeeds: [...feeds, feed], ...(config().news ? {} : { news: feed }) });
  return { answer: say("feedAdded", l, { f: feed.source }) };
}

export async function removeFeed(name: string, l: Lang): Promise<SkillDone> {
  const n = name.toLowerCase();
  const all = newsFeeds();
  const known = knownFeed(name);
  const f = all.find(x => x.url === known?.url) ?? all.find(x => x.source.toLowerCase() === n || x.source.toLowerCase().includes(n));
  if (!f) return { answer: say("feedNotThere", l, { f: name }) };
  const rest = (config().newsFeeds ?? []).filter(x => x.url !== f.url);
  const news = config().news?.url === f.url ? rest[0] : config().news;
  await updateConfig({ newsFeeds: rest, news: news as any });
  return { answer: say("feedRemoved", l, { f: f.source }) };
}

export async function newsOn(topic: string, l: Lang): Promise<SkillDone> {
  const items = (await headlines(topicFeed(topic, l).url)).slice(0, 5);
  if (!items.length) return { answer: say("noNews", l, { t: topic }) };
  // Google News ends each title with " - the paper": kept short.
  const titles = items.map(i => i.title.replace(/\s+-\s+[^-]+$/, ""));
  return { answer: say("newsOn", l, { t: topic, l: "" }).replace(/[:\s]+$/, ":"), visual: { kind: "list", title: topic, items: titles }, tags: ["notizie", topic.toLowerCase()] };
}

// ── the Dashboard ────────────────────────────────────────────────────────────

const SLOTS: Omit<DashPlace, "kind">[] = [
  { x: 2, y: 0, w: 2, h: 1 }, { x: 2, y: 1, w: 2, h: 1 }, { x: 0, y: 0, w: 2, h: 1 }, { x: 0, y: 1, w: 2, h: 1 },
  { x: 2, y: 0, w: 1, h: 1 }, { x: 3, y: 0, w: 1, h: 1 }, { x: 2, y: 1, w: 1, h: 1 }, { x: 3, y: 1, w: 1, h: 1 },
];
const overlaps = (a: Omit<DashPlace, "kind">, b: Omit<DashPlace, "kind">) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const places = (): DashPlace[] => (config().dashboard?.places ?? []).map(p => ({ ...p }));
const saveDash = (patch: Record<string, unknown>) => updateConfig({ dashboard: { ...(config().dashboard ?? { strip: "ticker" }), ...patch } as any });

export async function dashAdd(kind: string, l: Lang, chartOf?: string): Promise<SkillDone> {
  const ps = places();
  let chartNote = "";
  if (kind === "chart" && chartOf) {
    const f = await findSymbol(chartOf);
    if (!f || !sameName(chartOf, f)) return { answer: say("noSymbol", l, { n: chartOf }) };
    await saveDash({ chart: f.symbol });
    chartNote = say("chartSet", l, { s: f.name });
    if (ps.some(p => p.kind === "chart")) return { answer: chartNote };
  }
  // The chart is there and no company was given: the model meant to change which one it shows,
  // and left it out ("il grafico è già nella Home" was all the user got). Told, so it calls again.
  if (kind === "chart" && !chartOf && ps.some(p => p.kind === "chart")) {
    return { answer: `The chart is already on the Dashboard, showing ${config().dashboard?.chart ?? "a stock"}. To change which company it shows, call dashboard_widget again with "company".` };
  }
  if (ps.some(p => p.kind === kind)) return { answer: say("dashThere", l, { w: widgetName(kind, l) }) };
  const free = SLOTS.find(s => !ps.some(p => overlaps(p, s)));
  if (free) ps.push({ kind, ...free });
  else {
    // Full: in place of the last one that is not the clock.
    const k = [...ps.keys()].reverse().find(i => ps[i].kind !== "clock");
    if (k === undefined) return { answer: say("dashNotThere", l, { w: widgetName(kind, l) }) };
    ps[k] = { ...ps[k], kind };
  }
  await saveDash({ places: ps });
  return { answer: [say("dashAdded", l, { w: widgetName(kind, l) }), chartNote].filter(Boolean).join(" ") };
}

/** One widget in the place of another (its place, its size): "the chart of Apple instead of the notifications". */
export async function dashReplace(kind: string, old: string, l: Lang, chartOf?: string): Promise<SkillDone> {
  const ps = places();
  const k = ps.findIndex(p => p.kind === old);
  if (k < 0) return dashAdd(kind, l, chartOf);
  let chartNote = "";
  if (kind === "chart" && chartOf) {
    const f = await findSymbol(chartOf);
    if (!f || !sameName(chartOf, f)) return { answer: say("noSymbol", l, { n: chartOf }) };
    await saveDash({ chart: f.symbol });
    chartNote = say("chartSet", l, { s: f.name });
  }
  const rest = ps.filter((p, i) => i !== k && p.kind !== kind); // not twice
  rest.push({ ...ps[k], kind });
  await saveDash({ places: rest });
  return { answer: [say("dashReplaced", l, { w: widgetName(kind, l), o: ofThe(widgetName(old, l), l) }), chartNote].filter(Boolean).join(" ") };
}

export async function dashRemove(kind: string, l: Lang): Promise<SkillDone> {
  const ps = places();
  if (!ps.some(p => p.kind === kind)) return { answer: say("dashNotThere", l, { w: widgetName(kind, l) }) };
  await saveDash({ places: ps.filter(p => p.kind !== kind) });
  return { answer: say("dashRemoved", l, { w: widgetName(kind, l) }) };
}

export async function dashStrip(kinds: string[], l: Lang): Promise<SkillDone> {
  await saveDash({ stripItems: kinds });
  return { answer: say("strip", l, { w: kinds.length ? kinds.map(k => widgetName(k, l)).join(", ") : "—" }) };
}

// ── the weather's city ───────────────────────────────────────────────────────

export async function setCity(name: string, l: Lang): Promise<SkillDone> {
  const p = await findCity(name, l);
  if (!p) return { answer: say("noCity", l, { p: name }) };
  await updateConfig({ weather: { place: p.name, latitude: p.latitude, longitude: p.longitude } });
  return { answer: say("city", l, { p: p.name }) };
}

// ── a mail ───────────────────────────────────────────────────────────────────

/**
 * A mail drafted from what was said ("scrivi una mail a Marco che arrivo tardi"): a model writes it
 * if there is one, the words as said otherwise; it opens in Mail on the phone (to check and send).
 */
export async function draftMail(to: string, what: string, l: Lang): Promise<SkillDone> {
  const address = /[\w.+-]+@[\w-]+\.[\w.-]+/.exec(`${to} ${what}`)?.[0] ?? "";
  const who = address ? "" : to.trim();
  let subject = what.split(/[.!?]/)[0].slice(0, 60);
  let body = what;
  if (!missing("chat")) {
    const ask: Record<Lang, string> = {
      it: "Scrivi una breve email in italiano, a nome dell'utente. Prima riga: l'oggetto. Poi una riga vuota, poi il testo (saluto, 1-3 frasi, firma assente). Niente altro.",
      en: "Write a short email in English. First line: the subject. Then a blank line, then the body (greeting, 1-3 sentences, no signature). Nothing else.",
      es: "Escribe un correo breve en español. Primera línea: el asunto. Luego una línea vacía y el texto (saludo, 1-3 frases, sin firma). Nada más.",
      fr: "Écris un court e-mail en français. Première ligne : l'objet. Puis une ligne vide, puis le texte (salutation, 1-3 phrases, sans signature). Rien d'autre.",
      de: "Schreibe eine kurze E-Mail auf Deutsch. Erste Zeile: der Betreff. Dann eine Leerzeile, dann der Text (Anrede, 1-3 Sätze, ohne Signatur). Sonst nichts.",
      pt: "Escreve um email curto em português. Primeira linha: o assunto. Depois uma linha vazia e o texto (saudação, 1-3 frases, sem assinatura). Mais nada.",
    };
    const out = await chat(ask[l], [{ role: "user", content: `${who ? `Destinatario: ${who}\n` : ""}${what}` }]).catch(() => "");
    const lines = out.replace(/^(oggetto|subject|asunto|objet|betreff|assunto)\s*:\s*/i, "").trim().split("\n");
    if (lines.length > 1 && lines[0].length < 90) { subject = lines[0].trim(); body = lines.slice(1).join("\n").trim(); }
  }
  const url = `mailto:${encodeURIComponent(address)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  const t = who || address ? say("mailTo", l, { w: who || address }) : "";
  // Nothing opened without a yes: it asks first (the chat has the button too, to open it by hand).
  drafted.link = { label: say("openMail", l), url };
  Object.assign(confirm, {
    ask: "mail", at: Date.now(),
    run: async () => {
      try { platform().openUrl?.(url); } catch { /* the button */ }
      return { answer: say("mailOpen", l), link: { label: say("openMail", l), url } };
    },
  });
  return { answer: say("mailAsk", l, { t, s: subject }), link: drafted.link };
}

// ── the web ──────────────────────────────────────────────────────────────────

export async function searchWeb(query: string, l: Lang): Promise<SkillDone> {
  const found = await webSearch(query);
  if (!found.length) return { answer: say("nothingFound", l, { q: query }) };
  if (!missing("chat")) {
    const sys: Record<Lang, string> = {
      it: "Rispondi in italiano in massimo 40 parole, solo dai risultati dati. Niente markdown.",
      en: "Answer in English in at most 40 words, only from the results given. No markdown.",
      es: "Responde en español en 40 palabras como máximo, solo con los resultados dados. Sin markdown.",
      fr: "Réponds en français en 40 mots maximum, uniquement d'après les résultats. Sans markdown.",
      de: "Antworte auf Deutsch in höchstens 40 Wörtern, nur aus den Ergebnissen. Kein Markdown.",
      pt: "Responde em português em no máximo 40 palavras, só a partir dos resultados. Sem markdown.",
    };
    const text = found.slice(0, 5).map(r => `${r.title}: ${r.snippet}`).join("\n");
    const out = await chat(sys[l], [{ role: "user", content: `${query}\n\n${text}` }]).catch(() => "");
    if (out.trim()) return { answer: out.trim() };
  }
  return { answer: say("found", l, { l: found.slice(0, 2).map(r => `${r.title}: ${r.snippet}`).join(" ") }) };
}

// ── by the words ─────────────────────────────────────────────────────────────

/**
 * Juno's own commands about glyphOS's apps and settings: null when the words are none of these.
 * `q`: the question in lower case; `cased`: as said (names keep their capitals).
 */
export async function skill(q: string, cased: string, l: Lang): Promise<SkillDone | null> {
  const lower = cased.trim();
  // The Dashboard, one in place of another: "metti la borsa di Apple al posto delle notifiche".
  const instead = /^(.+?)\s+(?:al posto (?:di|del|dello|della|delle|dei|degli)|invece (?:di|del|della|delle|dei)|instead of|in place of|en lugar de(?:l| la| los| las)?|à la place (?:de|du|des)|anstelle (?:von|der|des)|statt (?:der|des|dem)?|em vez de|no lugar d[aeo]s?)\s+(.+?)(?:\s+(?:nella|sulla|in|on|en|dans|auf|na|no)\s+(?:dashboard|home|schermata.*|inicio|accueil|startseite|início))?[.?!]*$/i.exec(q.trim());
  // "metti il ticker di Apple in notifiche", "nel riquadro del meteo": the same, said shorter.
  const into = instead ? null : /^(.+?)\s+(?:in|nel|nella|sul|sulla|nei|negli|nelle|into|on|en|dans|auf|na|no)\s+(?:(?:posto|riquadro|widget|spazio|box|slot|place) (?:delle|dello|della|degli|dei|del|di|of the|of) )?(notifiche|notifications?|meteo|weather|calendario|agenda|calendar|notizie|news|orologio|clock)[.?!]*$/i.exec(q.trim());
  const swap = instead ?? into;
  const asked = swap?.[1].trim().replace(/^(?:(?:mi|me|puoi|potresti|per favore|please|can you|could you)\s+)+/i, "");
  if (swap && asked && ADD.test(asked) && !STRIP.test(swap[1])) {
    const instead = swap;
    const head = asked.replace(ADD, "").trim();
    const old = WIDGET_WORDS.find(([re]) => re.test(instead[2]))?.[1];
    // "la borsa di Apple", "il grafico di Nvidia", "le azioni Apple": the chart, on that company.
    // The last such word ("la borsa, il ticker di Apple": Apple).
    const of = /^.*\b(?:grafico|chart|gráfico|graphique|diagramm|borsa|azioni|titolo|ticker|stock|stocks|shares|bolsa|acciones|bourse|action|aktie|ações)\s+(?:di |de |del |della |dell'|of |von |do |da )?([^,]+)$/i.exec(head)?.[1];
    const kind = of ? "chart" : WIDGET_WORDS.find(([re]) => re.test(head))?.[1];
    if (kind && old) return dashReplace(kind, old, l, of ? trimArt(of) : undefined);
  }
  // Stocks: "aggiungi Apple alla borsa", "togli Tesla dai titoli".
  if (STOCKS.test(q) && !DASH.test(q) && !STRIP.test(q)) {
    if (ADD.test(q)) {
      const name = trimArt(lower.replace(ADD, "").replace(TAIL, ""));
      if (name && !STOCKS.test(name.toLowerCase())) return addStock(name, l);
    }
    if (REMOVE.test(q)) {
      const name = trimArt(lower.replace(REMOVE, "").replace(TAIL, ""));
      if (name && !STOCKS.test(name.toLowerCase())) return removeStock(name, l);
    }
  }
  // News feeds: "aggiungi il Post alle notizie", "togli BBC dalle notizie", "aggiungi il feed https://...".
  if (NEWS.test(q) && !DASH.test(q) && !STRIP.test(q)) {
    const feedWord = /^(?:(?:il |the |un |a )?(?:feed|rss)(?: rss)?(?: di| of| de| von| do| da)?\s+|(?:le |the )?(?:notizie|news) (?:di|da|from|de|von|do)\s+)/i;
    if (ADD.test(q)) {
      const name = trimArt(lower.replace(ADD, "").replace(TAIL, "").trim().replace(feedWord, ""));
      if (name && !NEWS.test(name.toLowerCase())) return addFeed(name, l);
    }
    if (REMOVE.test(q)) {
      const name = trimArt(lower.replace(REMOVE, "").replace(TAIL, "").trim().replace(feedWord, ""));
      if (name && !NEWS.test(name.toLowerCase())) return removeFeed(name, l);
    }
    // "notizie su Formula 1", "cerca notizie su Milano", "news about Apple".
    const on = /\b(?:notizie|news|noticias|actualités|nachrichten|notícias)\s+(?:su|sul|sulla|sui|sugli|di|riguardo|about|on|sobre|de|sur|über|zu)\s+(.+)$/i.exec(lower);
    if (on) return newsOn(trimArt(on[1]), l);
  }
  // The Dashboard: "metti il meteo nella home", "togli la borsa dalla dashboard", "metti il grafico di Nvidia".
  if (DASH.test(q) || /\b(grafico|chart|gráfico|graphique|diagramm) (?:di|de|of|von|do|da)\b/.test(q)) {
    const chartOf = /\b(?:grafico|chart|gráfico|graphique|diagramm) (?:di|de|of|von|do|da) (.+?)(?:\s+(?:nella|sulla|in|on|en|dans|auf|na|no)\s+.*)?$/i.exec(lower)?.[1];
    const kind = chartOf ? "chart" : WIDGET_WORDS.find(([re]) => re.test(q.replace(DASH, "")))?.[1];
    if (kind && (ADD.test(q) || chartOf) && !REMOVE.test(q)) return dashAdd(kind, l, chartOf ? trimArt(chartOf) : undefined);
    if (kind && REMOVE.test(q)) return dashRemove(kind, l);
  }
  // The bottom strip: "in basso metti le notizie", "nella striscia la borsa e le notizie".
  if (STRIP.test(q) && /\b(metti|mettimi|aggiungi|mostra|fai scorrere|scorr\w*|voglio|put|show|add|pon|muestra|mets|montre|zeig\w*|setze|põe|poe|mostra)\b/.test(q)) {
    const kinds = WIDGET_WORDS.filter(([re, k]) => re.test(q) && ["stocks", "news", "weather", "calendar", "notifications"].includes(k)).map(([, k]) => k);
    if (kinds.length) return dashStrip(kinds, l);
  }
  // The weather's city: "imposta il meteo su Roma", "cambia la città del meteo in Torino".
  const city = /^(?:imposta|cambia|metti|usa|set|change|use|pon|cambia|mets|change|setze|ändere|define|muda|põe)\s+(?:il |la |the |el |la |le |das |o |a )?(?:meteo|città del meteo|citta del meteo|weather(?: city)?|tiempo|ciudad del tiempo|météo|ville de la météo|wetter|wetterstadt|tempo|cidade do tempo)\s+(?:su|a|in|per|con|to|on|for|en|a|sur|à|auf|nach|para|em)\s+(.+)$/i.exec(lower);
  if (city) return setCity(trimArt(city[1]), l);
  // A mail: "scrivi una mail a Marco che arrivo tardi", "manda un'email a anna@x.it: ...".
  const mail = /^(?:scrivi|manda|invia|prepara|componi|mandami|write|send|draft|compose|escribe|envía|envia|manda|écris|envoie|rédige|schreib|schreibe|sende|escreve|envia|manda)\s+(?:una |un'|un |an |a |une |eine |um |uma )?(?:mail|email|e-mail|messaggio email|correo|courriel|e-mail)\s+(?:a|ad|per|to|para|à|pour|an|para)\s+(.+?)(?:\s*[:,]\s*|\s+(?:che|dicendo che|dicendogli che|dicendole che|per dirgli che|per dirle che|per dire che|saying(?: that)?|that|telling (?:him|her|them) (?:that)?|diciendo que|que|disant que|pour dire que|dass|und sag(?:e)?,? dass|dizendo que|a dizer que)\s+)(.+)$/i.exec(lower);
  if (mail) return draftMail(mail[1], mail[2], l);
  // The web: "cerca su internet …", "cerca online …", "search the web for …".
  const web = /^(?:cerca(?:mi)?|ricerca|trova(?:mi)?|search(?: for)?|look up|google|busca|cherche|recherche|such(?:e)?|pesquisa|procura)\s+(?:su internet|sul web|online|in rete|in internet|on the web|online|the web for|en internet|en la web|sur internet|sur le web|im internet|im web|na internet|na web)\s+(.+)$/i.exec(lower);
  if (web) return searchWeb(trimArt(web[1]), l);
  // A company, a price: "parlami di Nvidia", "quanto vale Apple", "come sta andando Ferrari in borsa".
  const price = /^(?:quanto (?:vale|valgono|costa|costano|fa|sta)|a quanto (?:sta|è)|com'è andat[ao]|come (?:sta andando|va|è andat[ao])|prezzo (?:di|delle azioni di)|quotazione (?:di|del|della)|how(?:'s| is| are) |what(?:'s| is) the (?:stock )?price of|price of|stock price of|cuánto vale|cómo va|cotización de|combien vaut|cours de|comment va|wie steht|wie läuft|kurs von|quanto vale|como está|cotação de)\s*(?:il titolo |le azioni (?:di )?|l'azione (?:di )?|the stock (?:of )?|shares of |la acción de |l'action |die aktie (?:von )?|as ações (?:da |de |do )?)?(.+?)(?:\s+(?:oggi|in borsa|today|doing|hoy|en bolsa|aujourd'hui|en bourse|heute|an der börse|hoje|na bolsa))*\s*\??$/i.exec(lower);
  if (price && price[1].split(/\s+/).length <= 4) {
    const r = await companyFacts(trimArt(price[1]), l, false).catch(() => null);
    if (r) return r;
  }
  const tell = /^(?:parlami (?:di|dell'azienda|della società)|dimmi (?:qualcosa )?(?:su|di)|informazioni su|info su|che azienda è|cosa fa (?:l'azienda )?|tell me about|info on|what does .+ do|háblame de|información sobre|parle-moi de|infos sur|erzähl mir von|infos über|fala-me de|fala de|informações sobre)\s+(?:l'azienda |la società |the company |la empresa |l'entreprise |die firma |a empresa )?(.+?)\??$/i.exec(lower);
  if (tell) {
    const name = trimArt(tell[1]);
    // Only a company: named so, or one of the user's stocks (not "parlami di Roma").
    const company = /\b(azienda|società|titolo|azioni|company|stock|shares|empresa|acción|entreprise|action|firma|aktie|ações)\b/.test(q);
    const own = config().stocks.some(s => shortName(s).toLowerCase() === name.toLowerCase());
    if (company || own) {
      const r = await companyFacts(name, l, true).catch(() => null);
      if (r) return r;
    }
  }
  return null;
}

/**
 * For the model: Juno's own skills, as tools it calls when it has understood what the user wants
 * (it reasons on the whole sentence; no words picked out). What changes something is done when the
 * user asked for it; a mail is only drafted, and opened in Mail after the user's yes.
 */
export function skillTools(l: Lang): Tool[] {
  const run = (f: () => Promise<SkillDone | null>) => async () => (await f())?.answer ?? "Nothing found.";
  const kinds = Object.keys(WIDGETS);
  return [
    { name: "company_info", description: "A listed company's share price today, its ranges, and who it is. Only for companies on the stock market.", parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
      run: a => run(() => companyFacts(String(a.name), l, true))() },
    { name: "todays_news", description: "Today's headlines from the user's own news sources, with a line on each: for \"the news\", \"what happened today\", \"a summary of the news\". Summarise what it returns, and nothing else: never a headline of your own.", parameters: { type: "object", properties: {} },
      run: async () => {
        const out: string[] = [];
        for (const f of newsFeeds().slice(0, 3)) {
          const items = await headlines(f.url).catch(() => []);
          for (const i of items.slice(0, 5)) out.push(`${f.source}: ${i.title}${i.summary ? ` — ${i.summary.slice(0, 140)}` : ""}`);
        }
        return out.length ? out.slice(0, 10).join("\n") : "The news sources could not be read now. Say so.";
      } },
    { name: "news_about", description: "The latest headlines about a topic.", parameters: { type: "object", properties: { topic: { type: "string" } }, required: ["topic"] },
      run: a => run(() => newsOn(String(a.topic), l))() },
    { name: "dashboard_widget",
      description: "Change the glasses' Dashboard (the layout is in your context). add: in a free box; remove; " +
        "replace: `widget` in the place of `instead_of` (one call for \"togli X e metti Y\"). A stock chart: " +
        "widget \"chart\" with `company`.",
      parameters: { type: "object", properties: {
        action: { type: "string", enum: ["add", "remove", "replace"] },
        widget: { type: "string", enum: kinds },
        instead_of: { type: "string", enum: kinds },
        company: { type: "string", description: "the chart's company. ALWAYS give it with widget \"chart\" — adding one, or changing which company the chart shows." },
      }, required: ["action", "widget"] },
      run: a => run(() => a.action === "remove" ? dashRemove(String(a.widget), l)
        : a.action === "replace" && a.instead_of ? dashReplace(String(a.widget), String(a.instead_of), l, a.company ? String(a.company) : undefined)
        : dashAdd(String(a.widget), l, a.company ? String(a.company) : undefined))() },
    { name: "dashboard_strip", description: "What scrolls along the bottom of the Dashboard (all of it, in order).",
      parameters: { type: "object", properties: { widgets: { type: "array", items: { type: "string", enum: ["stocks", "news", "weather", "calendar", "notifications"] } } }, required: ["widgets"] },
      run: a => run(() => dashStrip((a.widgets ?? []).map(String), l))() },
    { name: "stock_watchlist", description: "Follow a company in the Stocks app (add) or stop following it (remove).",
      parameters: { type: "object", properties: { action: { type: "string", enum: ["add", "remove"] }, company: { type: "string" } }, required: ["action", "company"] },
      run: a => run(() => a.action === "remove" ? removeStock(String(a.company), l) : addStock(String(a.company), l))() },
    { name: "news_feed", description: "Add a news source (a paper's name, a feed's address, or a topic) to the News app, or remove one.",
      parameters: { type: "object", properties: { action: { type: "string", enum: ["add", "remove"] }, source: { type: "string" } }, required: ["action", "source"] },
      run: a => run(() => a.action === "remove" ? removeFeed(String(a.source), l) : addFeed(String(a.source), l))() },
    { name: "set_weather_city", description: "The town the Weather app and the Dashboard show from now on (not for one question: get_weather takes a place).",
      parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
      run: a => run(() => setCity(String(a.city), l))() },
    { name: "draft_mail", description: "Draft a mail for the user to someone. It is NOT sent: the user is asked, and it opens in Mail on the phone after a yes.",
      parameters: { type: "object", properties: { to: { type: "string", description: "a name or an address" }, text: { type: "string", description: "what the mail says, as the user put it" } }, required: ["to", "text"] },
      run: async a => {
        const r = await draftMail(String(a.to), String(a.text), l);
        return r.answer;
      } },
  ];
}

/** For the model's context: the Dashboard, the watchlist, the feeds, the weather's town, as they are. */
export function settingsText(): string {
  const d = config().dashboard;
  const boxes = (d?.places ?? []).map(p => `${p.kind}${p.kind === "chart" && d?.chart ? ` (${d.chart})` : ""} at column ${p.x + 1}-${p.x + p.w}, row ${p.y + 1}${p.h > 1 ? `-${p.y + p.h}` : ""}`);
  return [
    `The Dashboard's boxes: ${boxes.join("; ") || "none"}. Its bottom strip: ${(d?.stripItems ?? []).join(", ") || d?.strip || "none"}. Widgets there can be: ${Object.keys(WIDGETS).join(", ")}.`,
    `Stocks the user follows: ${config().stocks.join(", ") || "none"}.`,
    `News sources: ${newsFeeds().map(f => f.source).join(", ") || "none"}.`,
    `The weather's town (Weather app, Dashboard): ${config().weather.place}.`,
  ].join("\n");
}

export { findSymbols, amount };
