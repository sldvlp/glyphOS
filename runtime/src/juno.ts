// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Juno: glyphOS's own assistant, over whatever is on show. Not an app among the others: the right
 * touch bar held anywhere (the Dashboard, a page, an app) and it listens; let go and it answers in
 * a panel along the bottom of the lenses (drawn by the glasses: L2_JUNO), then goes. A tap turns
 * the pages of a long answer, a double tap sends it away.
 *
 * It runs glyphOS: the apps, the timer, notes and mails, the way somewhere, the stocks it follows,
 * the news feeds, the Dashboard's widgets, the weather's city (jarvis.ts and skills.ts, by the
 * words); a model for the rest, with the web, the notes, the calendar and the same skills as tools.
 * Typed on the phone (its Juno page), it answers there and on the glasses.
 */
import { chat, effortOf, lastRoundsMs, languageName, missing, transcribe, translate, whisperDoing, whisperLeft, type Tool, type Turn } from "./ai.ts";
import { concat, level, Segmenter, whenQuiet } from "./audio.ts";
import { loadNotes, saveNotes } from "./notes.ts";
import { config } from "./config.ts";
import { assistantLink } from "./intent.ts";
import { cleanAnswer, command, lang, languageOf, notIn, offTopic, say, systemPrompt, userTurn, type Lang } from "./jarvis.ts";
import { L2 } from "./link.ts";
import { tr } from "./lang.ts";
import { platform } from "./platform.ts";
import { navigation } from "./nav.ts";
import { askFirst, awaiting, drafted, settingsText, skillTools } from "./skills.ts";
import { cards, assistantTools, textOf, webSearch } from "./tools.ts";

/** How the web's results are put to the model: answer from them, say so when they do not say. */
const FACTS: Record<Lang, string> = {
  it: "Risultati dal web (rispondi da questi, in breve; se non dicono la risposta, dillo e non inventare):",
  en: "Web results (answer from these, briefly; if they don't say, say so and don't make it up):",
  es: "Resultados de la web (responde con ellos, en breve; si no lo dicen, dilo y no inventes):",
  fr: "Résultats du web (réponds d'après eux, brièvement ; s'ils ne le disent pas, dis-le sans inventer) :",
  de: "Ergebnisse aus dem Web (antworte daraus, kurz; wenn sie es nicht sagen, sag es und erfinde nichts):",
  pt: "Resultados da web (responde a partir deles, em breve; se não disserem, diz e não inventes):",
};
import { ascii, utf8, wrap } from "./ui.ts";
import type { App } from "./api.ts";
import { appName, isHelp, sky, type Done } from "./jarvis.ts";
import { facts, recall, remember, tagsFor } from "./memory.ts";
import { currentFacts, engines, lastAudio } from "./status.ts";
import { fromText, tidy, visualText, type Visual } from "./visual.ts";
import { captionOf, drawPanel, panelPages } from "./panel.ts";

/** "Traduci", "trascrivi" (alone): Juno listens on, translating or writing down all it hears. */
// "Traduci", "inizia a tradurre", "avvia il traduttore", "start translating": the Translator.
const TRANSLATE_ON = /^(?:juno[\s,]*)?(?:(?:inizia|comincia|avvia|apri|fai partire|parti con|start|begin|open|empieza|inicia|abre|commence|lance|ouvre|starte|beginne|öffne|começa|abre)\s+(?:a\s+|ad\s+|to\s+|à\s+|con\s+|mit\s+)?(?:il\s+|la\s+|the\s+|el\s+|le\s+|den\s+|o\s+)?)?(?:tradurre|traduci|traduttore|traduzione|modalit[aà] traduzione|translat(?:e|ing|or|ion)|traducir|traduce|traductor|traduire|traduis|traducteur|traduction|übersetze[nr]?|übersetzung|traduzir|traduz|tradutor)(?:\s+(?:per favore|please|por favor|s'il te pla[iî]t|bitte))?[.!]?$/i;
const TRANSCRIBE_ON = /^(?:juno[\s,]*)?(?:trascrivi|trascrizione|modalit[aà] trascrizione|transcribe|transcription|transcribir|transcripción|transcris|transcrire|mitschreiben|mitschrift|transcreve|transcrição)[.!]?$/i;
// "Sottotitoli", "apri i sottotitoli", "live captions": the Captions app.
const CAPTIONS_ON = /^(?:juno[\s,]*)?(?:(?:inizia|avvia|apri|attiva|metti|fai partire|start|open|turn on|show|abre|activa|pon|ouvre|lance|active|mets|öffne|starte|zeig|abra|ativa|mostra)\s+)?(?:i\s+|the\s+|los\s+|les\s+|die\s+|as\s+)?(?:sottotitoli(?: dal vivo)?|(?:live )?captions|subt[ií]tulos(?: en vivo)?|sous-titres(?: en direct)?|(?:live-)?untertitel|legendas(?: ao vivo)?)[.!]?$/i;
const MODE_SAID = {
  translate: { it: "Traduco tutto quello che sento. Tocchi per smettere.", en: "I'll translate everything I hear. Tap to stop.", es: "Traduzco todo lo que oigo. Toque para parar.", fr: "Je traduis tout ce que j'entends. Touchez pour arrêter.", de: "Ich übersetze alles, was ich höre. Tippen zum Beenden.", pt: "Traduzo tudo o que ouço. Toque para parar." },
  transcribe: { it: "Scrivo tutto quello che sento. Tocchi per smettere: lo salvo in Note.", en: "I'll write down everything I hear. Tap to stop: I'll save it in Notes.", es: "Escribo todo lo que oigo. Toque para parar: lo guardo en Notas.", fr: "J'écris tout ce que j'entends. Touchez pour arrêter : je l'enregistre dans Notes.", de: "Ich schreibe alles mit, was ich höre. Tippen zum Beenden: ich speichere es in Notizen.", pt: "Escrevo tudo o que ouço. Toque para parar: guardo nas Notas." },
  saved: { it: "Trascrizione salvata in Note: «{t}».", en: "Transcript saved in Notes: \"{t}\".", es: "Transcripción guardada en Notas: «{t}».", fr: "Transcription enregistrée dans Notes : « {t} ».", de: "Mitschrift in Notizen gespeichert: „{t}“.", pt: "Transcrição guardada nas Notas: «{t}»." },
  nothing: { it: "Non ho sentito niente da scrivere.", en: "I heard nothing to write down.", es: "No oí nada que escribir.", fr: "Je n'ai rien entendu à écrire.", de: "Ich habe nichts gehört, das ich mitschreiben könnte.", pt: "Não ouvi nada para escrever." },
  stopped: { it: "Traduzione finita.", en: "Translation stopped.", es: "Traducción terminada.", fr: "Traduction terminée.", de: "Übersetzung beendet.", pt: "Tradução terminada." },
  title: { it: "Trascrizione del {d}", en: "Transcript of {d}", es: "Transcripción del {d}", fr: "Transcription du {d}", de: "Mitschrift vom {d}", pt: "Transcrição de {d}" },
} satisfies Record<string, Record<Lang, string>>;

/** What Juno does itself, whatever the apps (the apps add theirs: `juno.does`). */
const OWN: { en: string[] } & Partial<Record<Lang, string[]>> = {
  it: ["Rispondere a domande, cercando sul web e leggendo le pagine", "Dirle com'è un posto, un locale, un'azienda (prezzo in borsa, chi è)", "Preparare una mail (la apre solo se lei dice di sì)", "Controllare occhiali e app: «funziona tutto?»", "Cambiare la Home: widget, striscia in basso, grafico", "Ricordare tutto: «ricordati che…», «cosa le avevo chiesto su…?», «cosa sai di me?»", "Tenere il tempo: «timer di 5 minuti», «quanto manca?», «ferma il timer» (conta in alto su ogni schermata)", "Aprire qualsiasi app: «apri…»", "Tradurre quello che dicono intorno a lei: «traduci» (sopra quello che dicono, sotto nella sua lingua)", "Scrivere quello che sente: «trascrivi» (poi lo salva in Note)"],
  en: ["Answer questions, searching the web and reading the pages", "Tell you about a place, a restaurant, a company (its share price, who it is)", "Draft a mail (opened only when you say yes)", "Check the glasses and the app: \"is everything working?\"", "Change the Dashboard: widgets, the bottom strip, the chart", "Remember everything: \"remember that…\", \"what did I ask about…?\", \"what do you know about me?\"", "Keep time: \"a timer for 5 minutes\", \"how long is left?\", \"stop the timer\" (counting at the top of every screen)", "Open any app: \"open…\"", "Translate what people around you say: \"translate\" (what they say above, in your language below)", "Write down what it hears: \"transcribe\" (then saved in Notes)"],
};
const HELP_INTRO: Record<Lang, string> = { it: "Ecco cosa posso fare:", en: "Here's what I can do:", es: "Esto es lo que puedo hacer:", fr: "Voici ce que je peux faire :", de: "Das kann ich:", pt: "Eis o que posso fazer:" };
const MEMORY = /^(?:cosa|che cosa|che) (?:ti|le) (?:ho|avevo) (?:chiesto|detto)(?: (?:su|di|riguardo|a proposito di) (.+))?|^cerca(?:mi)? nella (?:tua |sua )?memoria (.+)|^(?:what|which) did i ask(?: you)?(?: about (.+))?|^search (?:your )?memory (?:for )?(.+)/i;
const MEM_NONE: Record<Lang, string> = { it: "Non trovo niente nella memoria su {q}.", en: "Nothing in my memory about {q}.", es: "No encuentro nada en mi memoria sobre {q}.", fr: "Rien dans ma mémoire sur {q}.", de: "Nichts in meinem Gedächtnis zu {q}.", pt: "Não encontro nada na memória sobre {q}." };
/** Where listening stopped, in every language of the app: {s} the seconds of sound, {e} why. */
const SOUND = {
  none: { it: "Dagli occhiali non è arrivato nessun audio: il microfono non ha mandato niente.", en: "No sound came from the glasses: the microphone sent nothing.", es: "De las gafas no llegó ningún audio: el micrófono no envió nada.", fr: "Aucun son n'est arrivé des lunettes : le micro n'a rien envoyé.", de: "Von der Brille kam kein Ton: das Mikrofon hat nichts gesendet.", pt: "Dos óculos não chegou nenhum áudio: o microfone não enviou nada." },
  short: { it: "Arrivati solo {s} s di audio: tenga premuto mentre parla.", en: "Only {s} s of sound came: hold the bar while you speak.", es: "Solo llegaron {s} s de audio: mantenga pulsada la barra mientras habla.", fr: "Seulement {s} s de son : maintenez la barre pendant que vous parlez.", de: "Nur {s} s Ton kamen an: halten Sie die Leiste, während Sie sprechen.", pt: "Só chegaram {s} s de áudio: mantenha a barra premida enquanto fala." },
  slow: { it: "Il riconoscimento vocale del telefono non ha risposto ({s} s di audio ricevuti).", en: "The phone's speech recognition did not answer ({s} s of sound received).", es: "El reconocimiento de voz del teléfono no respondió ({s} s de audio recibidos).", fr: "La reconnaissance vocale du téléphone n'a pas répondu ({s} s de son reçues).", de: "Die Spracherkennung des Telefons hat nicht geantwortet ({s} s Ton empfangen).", pt: "O reconhecimento de voz do telefone não respondeu ({s} s de áudio recebidos)." },
  words: { it: "Ho ricevuto {s} s di audio ma il telefono non ci ha trovato parole{e}. Provi «Riascolta l'ultimo audio» nell'app.", en: "I got {s} s of sound but the phone found no words in it{e}. Try \"Play the last audio\" in the app.", es: "Recibí {s} s de audio pero el teléfono no encontró palabras{e}. Pruebe «Reproducir el último audio» en la app.", fr: "J'ai reçu {s} s de son mais le téléphone n'y a trouvé aucun mot{e}. Essayez « Écouter le dernier audio » dans l'app.", de: "Ich habe {s} s Ton bekommen, aber das Telefon fand keine Wörter{e}. Versuchen Sie „Letztes Audio abspielen“ in der App.", pt: "Recebi {s} s de áudio mas o telefone não encontrou palavras{e}. Experimente «Ouvir o último áudio» na app." },
} satisfies Record<string, Record<Lang, string>>;

/**
 * "Ciao Juno", "mi senti?", "ci sei?": answered here, at once and always right (the model said
 * "Sì, Le sento. Come"). Only when that is all that was said: "ciao, che tempo fa?" goes on.
 */
/** Juno's name as Whisper hears it in each language. */
const NAME = /\b(?:juno|giuno|giono|giono|jono|jiono|iuno|yuno|jiuno|djuno|juneau|giunò|giunio|giunone|ciuno|chiuno|gjuno|junio|zuno|dsc?huno)\b/gi;
/**
 * Its name after a greeting, heard as anything: "ciao giorno", "ciao Giù", "ehi uno". Only right
 * after a greeting, so "che giorno è oggi" and "buongiorno" are left alone — a word on its own is
 * never taken for the name.
 */
/*
 * What a request is about, and the few tools that go with it. The phone's model, given all thirty
 * tools at once, often answered from memory instead of using one ("Hazama is not a place in
 * Milan", a headline nobody wrote): it reads the request first and says what it is about — one
 * word — and then gets only the tools of that subject, which it does use. "other": all of them.
 */
const SUBJECTS: Record<string, { about: string; tools: string[] }> = {
  places: { about: "going somewhere, directions, the way, where a venue or a street is, how far", tools: ["navigate_to", "find_place", "directions_on_phone"] },
  stocks: { about: "shares, a company's price or chart, the Stocks app, following a company", tools: ["open_app", "company_info", "stock_watchlist"] },
  news: { about: "the news, headlines, what happened, a news source", tools: ["todays_news", "news_about", "news_feed", "open_app"] },
  weather: { about: "the weather, rain, temperature, the forecast, the weather's town", tools: ["get_weather", "set_weather_city", "open_app"] },
  dashboard: { about: "the Dashboard (the Home on the glasses): its widgets, what is where, what scrolls at the bottom", tools: ["dashboard_widget", "dashboard_strip"] },
  notes: { about: "notes, a list (the shopping, what to pack: adding to it, ticking something off), writing something down, remembering a fact, what was said before", tools: ["list_notes", "search_notes", "read_note", "create_note", "delete_note", "open_note", "list_item", "remember_fact", "search_memory"] },
  time: { about: "a timer, a stopwatch, a reminder, a calendar event", tools: ["start_timer", "stopwatch", "add_event", "add_reminder"] },
  apps: { about: "opening an app on the glasses or on the phone, a command inside an app, translating or transcribing what people say", tools: ["open_app", "app_command", "open_phone_app", "live_mode"] },
  house: { about: "the house's appliances: the fridge, the freezer, their temperature, the television (turning it on, its volume, channels, opening Netflix, YouTube, Disney+, putting a film, a series or a video on)", tools: ["home_status", "fridge_temperature", "fridge_mode", "tv", "tv_watch"] },
  internet: { about: "the internet connection, the Wi-Fi, the router or modem: whether it works, how fast, restarting it", tools: ["internet_status", "router_restart"] },
  shortcut: { about: "running a shortcut of the iPhone's Shortcuts app by name, the robot vacuum, the lights", tools: ["run_shortcut"] },
  mail: { about: "writing a mail or a message to someone", tools: ["draft_mail"] },
  web: { about: "a fact to look up, a question about the world, anything to search", tools: ["web_search", "read_page", "show_card"] },
  card: { about: "something to show drawn: a recipe, a table, a chart, a ranking, a comparison, steps to follow", tools: ["show_card", "web_search"] },
  // Not all forty tools: given all of them the phone's model read a prompt of 24,000 characters,
  // took minutes, and iOS closed the app ("dammi la ricetta della carbonara"). A few that fit.
  other: { about: "a greeting, small talk, a question about Juno or the glasses, anything else", tools: ["show_card", "web_search", "open_app", "app_command", "remember_fact"] },
};
/** The question that sorts a request: only the subjects whose tools this user has (no house set up: no "house"). */
const subjectAsk = (have: Set<string>) => "What is this request about? Answer with ONE word from this list, nothing else:\n" +
  Object.entries(SUBJECTS).filter(([, v]) => !v.tools.length || v.tools.some(t => have.has(t))).map(([k, v]) => `${k}: ${v.about}`).join("\n");

/** Something to be drawn was asked for (a recipe, a table, a chart). */
const DRAWN_ASK = /\b(ricett\w*|tabell\w*|grafic\w*|classifica|recipes?|tables?|charts?|ranking|receta\w*|tablas?|recett\w*|tableau\w*|graphique\w*|rezept\w*|tabelle\w*|diagramm\w*|receit\w*|tabela\w*)\b/i;

// The model writing about the person instead of to him: its own notes, shown as the answer.
const ABOUT_USER = /\b(?:all['’]utente|l['’]utente|dell['’]utente|the user|el usuario|l['’]utilisateur|der nutzer|o usu[áa]rio|chiedimi se|chiedi(?:gli)? se|ask (?:me|him|them) (?:if|whether))\b/i;
const GREET = "ciao|ehi|eh|hey|ei|ok|okay|senti|scusa|salve|buongiorno|buonasera|hola|hello|hi|salut|bonjour|hallo|olá|ola";
const GREET_NAME = new RegExp(`\\b(${GREET})([\\s,]+)(?:giugno|giorno|giu|giù|gio|june|uno|unto|giunto|tuno|duno|nuno|bruno)(?![\\wàèéìòùâêîôûäëïöüñç])`, "gi");

/** How Juno calls the user (Jarvis's "sir"), in each language. */
export const SIR: Record<Lang, string> = { it: "signore", en: "sir", es: "señor", fr: "monsieur", de: "Sir", pt: "senhor" };

function greeting(question: string, l: Lang): string | null {
  const q = question.toLowerCase().replace(/[.,!?¿¡]/g, " ").replace(NAME, " ").replace(/\s+/g, " ").trim();
  if (!q) return null;
  // Greeting words, one or more ("ehi ciao", "ciao ciao", "hey hi"), maybe with "come va".
  const W = "(?:ciao|ehi|eh|ehila|ehilà|hey|ei|oh|ok|okay|buongiorno|buonasera|buonanotte|salve|hello|hi|hola|bonjour|salut|hallo|olá|ola|oi|yo|sup|wassup|whatsapp|what's up|whats up|what up|good morning|good afternoon|good evening|hey there|hi there)";
  const HOW = "(?:come (?:va|stai|sta|andiamo)|tutto (?:bene|ok|a posto|apposto)|how are you|how's it going|qué tal|cómo estás|ça va|comment ça va|wie geht's|wie geht es (?:dir|ihnen)|tudo bem|como estás)";
  const hear = new RegExp(`^(?:${W} )*(?:mi senti|mi sente|ci sei|ci sente|sei li|sei lì|funzioni|can you hear me|are you there|me oyes|me oye|me escuchas|estás ahí|tu m'entends|vous m'entendez|tu es là|vous êtes là|hörst du mich|hören sie mich|bist du da|sind sie da|ouves-me|ouve-me|estás aí|está aí)(?: bien| bene| gut| bem)?$`);
  const hello = new RegExp(`^(?:${W}(?: ${W})*(?: ${HOW})?|${HOW})$`);
  const h = new Date().getHours();
  const sir = SIR[l];
  if (hear.test(q)) return { it: `Sì, ${sir}, la sento perfettamente. Mi dica.`, en: `Loud and clear, ${sir}. Go ahead.`, es: `Sí, ${sir}, le oigo perfectamente. Dígame.`, fr: `Oui, ${sir}, je vous entends parfaitement. Je vous écoute.`, de: `Laut und deutlich, ${sir}. Bitte sprechen Sie.`, pt: `Sim, ${sir}, oiço-o perfeitamente. Diga.` }[l];
  if (hello.test(q)) {
    const how = new RegExp(`${HOW}$`).test(q);
    const part = h < 13 ? 0 : h < 18 ? 1 : 2;
    const hi = { it: ["Buongiorno", "Buon pomeriggio", "Buonasera"], en: ["Good morning", "Good afternoon", "Good evening"], es: ["Buenos días", "Buenas tardes", "Buenas noches"], fr: ["Bonjour", "Bonjour", "Bonsoir"], de: ["Guten Morgen", "Guten Tag", "Guten Abend"], pt: ["Bom dia", "Boa tarde", "Boa noite"] }[l][part];
    const fine = { it: " Tutto in ordine, grazie.", en: " All systems running, thank you.", es: " Todo en orden, gracias.", fr: " Tout est en ordre, merci.", de: " Alles in Ordnung, danke.", pt: " Tudo em ordem, obrigado." }[l];
    const help = { it: "Come posso aiutarla?", en: "How may I help you?", es: "¿En qué puedo ayudarle?", fr: "Comment puis-je vous aider ?", de: "Wie kann ich Ihnen helfen?", pt: "Em que posso ajudá-lo?" }[l];
    return `${hi}, ${sir}.${how ? fine : ""} ${help}`;
  }
  return null;
}

/** "Torna alla home", "chiudi l'app", "esci": back to the Dashboard. */
const HOME = /^(?:(?:juno\s*,?\s*)?(?:torna|tornare|vai|portami|riportami|go back|go|take me|vuelve|volver|ve|llévame|retourne|retour|va|ramène-moi|zurück|geh|bring mich|volta|voltar|vai|leva-me)(?: alla| a| in| to(?: the)?| al| à la| à l'| zum| zur| ao| à| para o)? ?(?:home|dashboard|pagina principale|inicio|accueil|startseite|início)|chiudi(?: l'app| l'applicazione| tutto| questa app)?|esci(?: dall'app| dall'applicazione)?|home|dashboard|close(?: the)? app|exit|cierra(?: la app)?|salir|ferme(?: l'app)?|quitter|schließen|app schließen|beenden|fecha(?: a app)?|sair)$/i;
const HOME_SAID: Record<Lang, string> = { it: "Torno alla home.", en: "Back to the Dashboard.", es: "Vuelvo al inicio.", fr: "Retour à l'accueil.", de: "Zurück zum Dashboard.", pt: "De volta ao início." };
const REMEMBER = /^(?:ricordati|ricorda|tieni a mente|memorizza|segnati|remember|keep in mind|recuerda|acuérdate de|souviens-toi|retiens|merk dir|merke dir|denk daran|lembra-te|lembre-se|memoriza),?(?: che| that| que| qu'| dass) (.+)$()/i;
const ABOUT_ME = /^(?:(?:cosa|che cosa) (?:sai|ricordi) (?:di|su) me|what do you (?:know|remember) about me|qué sabes de mí|que sais-tu de moi|qu'est-ce que tu sais de moi|was weißt du über mich|o que sabes (?:de|sobre) mim)/i;
const KEPT: Record<Lang, string> = { it: "D'accordo, me lo ricordo: «{f}».", en: "OK, I'll remember: \"{f}\".", es: "De acuerdo, lo recordaré: «{f}».", fr: "D'accord, je retiens : « {f} ».", de: "In Ordnung, ich merke es mir: „{f}“.", pt: "Está bem, vou lembrar-me: «{f}»." };
const NO_FACTS: Record<Lang, string> = { it: "Non mi ha ancora chiesto di ricordare niente: mi dica «ricordati che…».", en: "You haven't asked me to remember anything yet: say \"remember that…\".", es: "Aún no me ha pedido recordar nada: diga «recuerda que…».", fr: "Vous ne m'avez encore rien demandé de retenir : dites « souviens-toi que… ».", de: "Sie haben mich noch nichts merken lassen: sagen Sie „merk dir, dass…“.", pt: "Ainda não me pediu para lembrar nada: diga «lembra-te que…»." };
const FACTS_INTRO: Record<Lang, string> = { it: "Ecco cosa so di lei:", en: "Here's what I know about you:", es: "Esto es lo que sé de usted:", fr: "Voici ce que je sais de vous :", de: "Das weiß ich über Sie:", pt: "Eis o que sei de si:" };
/** About glyphOS itself (the glasses, the microphone, the app, Juno): answered from Juno's context, not the web. */
const OURS = /\b(juno|glyphos|g1|occhiali|lenti|lente|microfono|touch ?bar|barra (sinistra|destra)|firmware|braccio (sinistro|destro)|questa app|l'app|mi senti|non senti|ti sento|glasses|microphone|touch bar|this app)\b/i;
const HEARD: Record<Lang, string> = { it: "Ho sentito «{q}», ma non ho capito: può ripetere?", en: "I heard \"{q}\", but didn't understand: could you say it again?", es: "He oído «{q}», pero no lo he entendido: ¿puede repetirlo?", fr: "J'ai entendu « {q} », mais je n'ai pas compris : pouvez-vous répéter ?", de: "Ich habe „{q}“ gehört, aber nicht verstanden: bitte noch einmal?", pt: "Ouvi «{q}», mas não percebi: pode repetir?" };
const MEM_ONE: Record<Lang, string> = { it: "Ho trovato una domanda:", en: "I found one question:", es: "He encontrado una pregunta:", fr: "J'ai trouvé une question :", de: "Ich habe eine Frage gefunden:", pt: "Encontrei uma pergunta:" };
const MEM_FOUND: Record<Lang, string> = { it: "Ho trovato {n} domande:", en: "I found {n} questions:", es: "He encontrado {n} preguntas:", fr: "J'ai trouvé {n} questions :", de: "Ich habe {n} Fragen gefunden:", pt: "Encontrei {n} perguntas:" };

/** A pair of glasses Juno can talk through (glasses.ts). */
export interface JunoGlasses {
  readonly connected: boolean;
  readonly appNames: string[];
  /** The tab on show: 0 the glasses' own pages, 1.. the apps (appNames). */
  readonly currentTab?: number;
  /** The apps themselves: what each adds to Juno. */
  readonly modules?: App[];
  send(msg: Uint8Array): void;
  open(name: string): void;
  /** The microphone's pieces of this listening: received, lost on the way (20 ms each). */
  audioCount?(): { received: number; lost: number };
  audioReset?(): void;
  log?(text: string): void;
}


type State = "idle" | "listening" | "sending" | "thinking" | "answer" | "error" | "info" | "warning" | "translating" | "transcribing";
/** What it says of itself, three levels: something it is doing (info), something to do (warning), something wrong (error). */
export type Level = "info" | "warning" | "error";
const SAID = new Set<State>(["answer", "error", "info", "warning"]);
const STATE_CODE: Record<State, number> = { idle: 0, listening: 1, sending: 1, thinking: 2, answer: 3, error: 4, info: 5, warning: 6, translating: 7, transcribing: 8 };
// Its words in the smaller reading font: four lines a page, about thirty letters more on each.
const WIDTH = 560, LINES = 5, FONT = "read" as const;
/** A message as the panel's pages: all of it, four lines a page (never cut). */
const CALL_HEAD: Record<Lang, string> = { en: "INCOMING CALL", it: "CHIAMATA IN ARRIVO", es: "LLAMADA ENTRANTE", fr: "APPEL ENTRANT", de: "EINGEHENDER ANRUF", pt: "CHAMADA A CHEGAR" };
const CALL_REFUSE: Record<Lang, string> = { en: "hold the left bar to refuse", it: "tenga premuto a sinistra per rifiutare", es: "mantenga la izquierda para rechazar", fr: "maintenez la gauche pour refuser", de: "links halten zum Ablehnen", pt: "segure a esquerda para recusar" };
const paged = (text: string): string[][] => {
  const lines = wrap(text, WIDTH, FONT), out: string[][] = [];
  for (let i = 0; i < lines.length; i += LINES) out.push(lines.slice(i, i + LINES));
  return out.length ? out : [[""]];
};

/**
 * What the model may use. Reading, always: the web, a page, the weather, the notes, a company, the
 * news on a topic. Doing, only when the words ask for exactly that (a reminder, an event, an app
 * opened); nothing that leaves the glasses (a mail, a message), nothing deleted, never on the
 * model's own initiative: those are Juno's own commands, said in words, and asked again before.
 */
const READ = ["web_search", "read_page", "get_weather", "list_notes", "search_notes", "read_note", "company_info", "news_about", "todays_news", "find_place"];
const DO: [RegExp, string][] = [
  [/\b(ricordami|promemoria|remind me|reminder|recuérdame|rappelle-moi|erinnere mich|lembra-me)\b/i, "add_reminder"],
  [/\b(aggiungi|metti|segna|crea|add|put|create|schedule|añade|ajoute|füge|adiciona)\b.*\b(calendario|agenda|evento|appuntamento|calendar|event|meeting|calendrier|kalender|termin)\b/i, "add_event"],
  [/^(apri|aprimi|open|abre|ouvre|öffne|abra)\b/i, "open_app"],
];
function toolsFor(question: string, all: Tool[]): Tool[] {
  const want = new Set<string>(READ);
  for (const [re, name] of DO) if (re.test(question)) want.add(name);
  return all.filter(t => want.has(t.name));
}

/** A place asked about: a restaurant, a shop, its menu or hours. */
const PLACE = /\b(ristorante|locale|posto|bar|pizzeria|trattoria|osteria|sushi|negozio|pub|caffè|caffe|hotel|museo|mangiar\w*|cucin\w*|menu|menù|orari|aperto|chiude|apre|indirizzo|dove si trova|restaurant|place|shop|store|menu|opening hours|open now|where is|food|eat)\b/i;
/** The words around a place's name, dropped to find it on the maps. */
const STOP = /\b(che|cosa|cos'?|fanno|fa|da|di|del|della|dello|dei|al|alla|allo|ai|in|a|mangiare|mangia|si|mangiano|cucinano|cucina|servono|serve|quali|qual|sono|gli|le|la|il|lo|i|un|una|uno|orari|orario|apre|chiude|aperto|è|e|com'?|come|mi|dici|dimmi|sai|sa|questo|questa|quel|quello|posto|locale|ristorante|chiamato|chiamata|chiama|ce|c'?|what|do|does|they|serve|eat|food|at|the|in|is|of|place|called|restaurant|menu|menù|hours|open)\b/gi;

/** A request to do something (not to know something): it must end in a tool doing it, or a question. */
const DO_VERBS = /\b(apri\w*|chiudi\w*|metti\w*|togli\w*|aggiungi\w*|rimuovi\w*|sostituisci|cambia\w*|imposta\w*|ricordati|ricorda che|segna\w*|salva\w*|avvia\w*|ferma\w*|scrivi\w*|manda\w*|portami|naviga\w*|open|close|put|take off|remove|add|replace|change|set|remember|save|start|stop|write|send|take me|navigate|abre|cierra|pon|quita|añade|cambia|ouvre|ferme|mets|enlève|ajoute|öffne|schließ|setze|entfern|füge|abra|feche|põe|tira|adiciona)\b/i;

/** show_card's arguments as a drawing; null when they hold nothing to draw. */
/**
 * The forecast the weather tool just fetched, drawn: its own numbers, not the model's words. It
 * answered "tomorrow in Rome there will be fog, 2 to 14 degrees" and drew nothing, while every
 * figure for it was already in hand.
 */
function weatherVisual(l: Lang): Visual | null {
  const c = cards.weather;
  if (!c || !c.days.length) return null;
  cards.weather = null; // this question's, not the next one's
  const loc = l === "en" ? "en-GB" : l;
  const dayName = (iso: string, i: number) => {
    const t = new Date(iso + "T12:00");
    const k = Math.round((t.getTime() - new Date(new Date().toDateString() + " 12:00").getTime()) / 86400_000);
    if (k === 0) return tr("Today");
    if (k === 1) return tr("Tomorrow");
    void i;
    const n = new Intl.DateTimeFormat(loc, { weekday: "short", day: "numeric" }).format(t);
    return n[0].toUpperCase() + n.slice(1);
  };
  const round = (n: number) => `${Math.round(n)}°`;
  if (c.days.length === 1) {
    const d = c.days[0];
    return { kind: "facts", title: c.place, items: [
      { label: tr("Sky"), value: sky(d.code, l) },
      { label: tr("Min"), value: round(d.min) },
      { label: tr("Max"), value: round(d.max) },
      // Four at most, so it is one page and nothing is cut: a fifth put the rest on a page of its
      // own, with its value clipped to "10° poco nuvo…". What it is doing now is on the Dashboard.
      ...(d.rain > 0 ? [{ label: tr("Rain"), value: `${Math.round(d.rain)}%` }]
        : c.now ? [{ label: tr("Now"), value: `${round(c.now.temp)} ${sky(c.now.code, l)}` }] : []),
    ] };
  }
  return { kind: "table", title: c.place, columns: [tr("Day"), tr("Min"), tr("Max"), tr("Sky")],
    rows: c.days.slice(0, 7).map((d, i) => [dayName(d.date, i), round(d.min), round(d.max), sky(d.code, l)]) };
}

function cardOf(a: Record<string, any>): Visual | null {
  const strs = (x: unknown) => (Array.isArray(x) ? x.map(v => String(v)).filter(Boolean) : []);
  const nums = (x: unknown) => (Array.isArray(x) ? x.map(Number).filter(Number.isFinite) : []);
  const title = a.title ? String(a.title) : undefined;
  switch (a.layout) {
    case "table": {
      const columns = strs(a.columns), rows = (Array.isArray(a.rows) ? a.rows : []).map(strs).filter((r: string[]) => r.length);
      return columns.length && rows.length ? { kind: "table", title, columns, rows } : null;
    }
    case "list": { const items = strs(a.items); return items.length ? { kind: "list", title, items } : null; }
    case "bars": {
      const labels = strs(a.labels), values = nums(a.values);
      const items = labels.slice(0, values.length).map((label, i) => ({ label, value: values[i] }));
      return items.length ? { kind: "bars", title, unit: a.unit ? String(a.unit) : undefined, items } : null;
    }
    case "line": {
      const points = nums(a.points).length ? nums(a.points) : nums(a.values);
      return points.length > 1 ? { kind: "line", title, unit: a.unit ? String(a.unit) : undefined, points, from: a.from ? String(a.from) : undefined, to: a.to ? String(a.to) : undefined } : null;
    }
    case "recipe": {
      const ingredients = strs(a.ingredients), steps = strs(a.steps).length ? strs(a.steps) : strs(a.items);
      return ingredients.length || steps.length ? { kind: "recipe", title, ingredients, steps } : null;
    }
    case "facts": {
      const labels = strs(a.labels), values = Array.isArray(a.values) ? a.values.map(String) : [];
      const items = labels.length ? labels.map((label, i) => ({ label, value: values[i] ?? "" }))
        : strs(a.items).map(x => { const k = x.indexOf(":"); return k > 0 ? { label: x.slice(0, k).trim(), value: x.slice(k + 1).trim() } : { label: x, value: "" }; });
      return items.length ? { kind: "facts", title, items } : null;
    }
  }
  return null;
}

/** Tools whose answer is a sentence for the user, in their language (what was done, or why not). */
/** An app on the phone opened: said in the user's language (the tools' answers are the answer). */
const DROPPED: Record<Lang, string> = {
  it: "Ha lasciato l'app: ho lasciato perdere la domanda. Me la rifaccia pure.",
  en: "You left the app, so I let the question go. Ask me again.",
  es: "Ha salido de la app: he dejado la pregunta. Vuelva a pedírmelo.",
  fr: "Vous avez quitté l'app : j'ai laissé tomber la question. Redemandez-moi.",
  de: "Sie haben die App verlassen: ich habe die Frage fallen lassen. Fragen Sie noch einmal.",
  pt: "Saiu da app: deixei a pergunta. Volte a pedir-me.",
};
const PHONE_APP_ASK: Record<Lang, string> = {
  it: "Apro {a} sul telefono?",
  en: "Shall I open {a} on the phone?",
  es: "¿Abro {a} en el teléfono?",
  fr: "J'ouvre {a} sur le téléphone ?",
  de: "Soll ich {a} auf dem Telefon öffnen?",
  pt: "Abro {a} no telefone?",
};
const PHONE_APP: Record<Lang, string> = {
  it: "Ho aperto {a} sul telefono, signore.",
  en: "I've opened {a} on the phone, sir.",
  es: "He abierto {a} en el teléfono, señor.",
  fr: "J'ai ouvert {a} sur le téléphone, monsieur.",
  de: "Ich habe {a} auf dem Telefon geöffnet, Sir.",
  pt: "Abri o {a} no telefone, senhor.",
};
/** Still nothing after minutes: said, so the panel is not left on THINKING for ever. */
const TOO_LONG: Record<Lang, string> = {
  it: "Ci sto mettendo troppo, signore: il telefono è lento quando l'app non è in primo piano. Riprovi, o apra l'app.",
  en: "This is taking too long, sir: the phone is slow while the app is off screen. Try again, or open the app.",
  es: "Estoy tardando demasiado, señor: el teléfono va lento con la app fuera de pantalla. Inténtelo otra vez, o abra la app.",
  fr: "Je mets trop de temps, monsieur : le téléphone est lent quand l'app n'est pas à l'écran. Réessayez, ou ouvrez l'app.",
  de: "Das dauert zu lange, Sir: das Telefon ist langsam, wenn die App nicht im Vordergrund ist. Versuchen Sie es erneut, oder öffnen Sie die App.",
  pt: "Estou a demorar demasiado, senhor: o telefone é lento com a app fora do ecrã. Tente de novo, ou abra a app.",
};
const SAYS_ITSELF = new Set(["dashboard_widget", "dashboard_strip", "stock_watchlist", "news_feed", "set_weather_city", "draft_mail", "app_command", "open_phone_app"]);

/** An answer that says something was done (opened, put, added, removed, set, kept, started). */
const CLAIMS = /\b(apro|aperto|aprendo|visualizzo|mostro|ho messo|metto|ho tolto|tolgo|ho aggiunto|aggiungo|ho rimosso|rimuovo|ho sostituito|ho impostato|imposto|ho cambiato|cambio|ho salvato|ho segnato|ho avviato|avvio|ho creato|creo|fatto|eccol[oa]|opening|opened|i've opened|showing|i've put|added|removed|replaced|i've set|saved|started|done|abro|he abierto|muestro|j'ouvre|j'ai ouvert|ich öffne|geöffnet|abri|abro)\b/i;
const NOT_DONE: Record<Lang, string> = {
  it: "Non sono riuscito a farlo, signore.", en: "I couldn't do that, sir.", es: "No he podido hacerlo, señor.",
  fr: "Je n'ai pas pu le faire, monsieur.", de: "Das konnte ich nicht tun, Sir.", pt: "Não consegui fazê-lo, senhor.",
};

/** Small talk, sums, a word to translate: no web for those. */
const NO_WEB = /^(ciao|grazie|ok|si|sì|no|come stai|buongiorno|buonasera|hi|hello|thanks)\b|come si dice|how do you say|traduci|translate|quanto fa \d|what is \d|calcola|\d+\s*[-+*/x]\s*\d+/i;

/**
 * Before the model answers: what the web says (a search, and the first two pages read). A small
 * model on the phone rarely calls its tools; given the facts, it answers from them. A place, a
 * shop, a restaurant ("cosa fanno da mangiare da AJY a Milano"): found and read, not guessed.
 */
async function research(question: string): Promise<string> {
  // A place (a restaurant, a shop, "questo posto"): the phone's maps find it first (its name as
  // written, its address), then the web is asked about that name.
  let place = "";
  let query = question;
  if (PLACE.test(question) && platform().searchPlaces) {
    const name = question.toLowerCase().replace(STOP, " ").replace(/[?!.,"']/g, " ").replace(/\s+/g, " ").trim();
    const near = navigation.here;
    const hits = await platform().searchPlaces!(name || question, near).catch(() => []);
    if (hits.length) {
      place = hits.slice(0, 2).map(h => `${h.name}${h.detail ? `, ${h.detail}` : ""}`).join(" | ");
      query = `${hits[0].name} ${hits[0].detail?.split(",").slice(-1)[0] ?? ""} ${/mangi|menu|men[uù]|cucin|piatt|food|eat|dish/i.test(question) ? "menu" : ""}`.trim();
    }
  }
  const found = await webSearch(query).catch(() => []);
  if (!found.length) return place ? `Maps: ${place}` : "";
  const list = found.slice(0, 5).map((r, i) => `[${i + 1}] ${r.title}: ${r.snippet} (${r.url})`).join("\n");
  const read = async (url: string) => {
    if (/\.pdf($|\?)/i.test(url)) return "";
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 4500);
    try {
      const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (glyphOS Juno)" }, signal: ctl.signal });
      return r.ok ? textOf(await r.text()).slice(0, 1200) : "";
    } catch { return ""; } finally { clearTimeout(t); }
  };
  const pages = await Promise.all(found.slice(0, 2).map(r => read(r.url)));
  return (place ? `Maps: ${place}\n` : "") + list + pages.map((p, i) => (p ? `\n\n[${i + 1}] page: ${p}` : "")).join("");
}

/** A tool call written as text: `name {json}`, `{"name": …, "arguments": …}`, or in <tool_call> tags. */
export function textToolCall(text: string, tools: Tool[]): { tool: Tool; args: Record<string, any> } | null {
  const t = text.replace(/<\/?tool_call>/g, "").trim();
  const byName = /^`*([a-z_]+)`*\s*[:(]?\s*(\{[\s\S]*\})\s*\)?\s*$/i.exec(t);
  try {
    if (byName) {
      const tool = tools.find(x => x.name === byName[1]);
      if (tool) return { tool, args: JSON.parse(byName[2]) };
    }
    const json = /\{[\s\S]*\}/.exec(t)?.[0];
    if (json && /"name"\s*:/.test(json)) {
      const j = JSON.parse(json);
      const tool = tools.find(x => x.name === (j.name ?? j.function?.name));
      if (tool) {
        const a = j.arguments ?? j.parameters ?? j.function?.arguments ?? {};
        return { tool, args: typeof a === "string" ? JSON.parse(a) : a };
      }
    }
  } catch { /* not a call after all */ }
  return null;
}

class Juno {
  state: State = "idle";
  /** What it is doing, as the phone shows it ("Searching the web"). */
  doing = "";
  private glasses = new Set<JunoGlasses>();
  /** The pair that asked (its microphone, its apps): the answer goes there. */
  private from: JunoGlasses | null = null;
  private parts: Int16Array[] = [];
  private heardAt = 0;
  private heldAt = 0;
  private loudAt = 0;
  private spoke = false;
  private handsFree = false;
  private voice = 0;
  private sentVoice = -1;
  private voiceAt = 0;
  private pages: string[][] = [];
  private page = 0;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private quietTimer: ReturnType<typeof setInterval> | null = null;
  private history: Turn[] = [];
  private asking = 0; // the newest question: an older answer coming late is not shown
  /** The microphone kept on after the bar was let go (hands free): who turns it off. */
  private mic: ((on: boolean) => void) | null = null;
  /** The Juno app on show on the glasses: it draws Juno itself, the panel stays away. */
  /** The answer as the model writes it, while it is still thinking (not the answer yet). */
  private draft: string[] = [];

  /** The answer's drawing in the panel: its pages, after the words' pages, and the words over it. */
  private drawnPages = 0;
  private caption: string[] = [];
  /** The last question and its answer (the Juno app shows them), and what it drew. */
  question = "";
  reply = "";
  visual: Visual | null = null;
  private changed = new Set<() => void>();
  /** Told whenever what Juno shows changes (the Juno app redraws). */
  onChange(fn: () => void): () => void { this.changed.add(fn); return () => this.changed.delete(fn); }
  /** The voice now, 0-1 (the app's bars). */
  get level(): number { return this.voice; }
  /** The answer's lines, as the panel pages them. */
  get answerPages(): string[][] { return this.pages; }
  get pageOnShow(): number { return this.page; }

  constructor() {
    // Typed on the phone: answered as if said.
    assistantLink.ask = text => void this.think(text);
  }

  attach(g: JunoGlasses): void { this.glasses.add(g); }
  detach(g: JunoGlasses): void { this.glasses.delete(g); if (this.from === g) this.from = null; }

  /** From the glasses (L2_INPUT): 6 the right bar held, 7 let go, 8 a tap on the panel, 9 a double tap. */
  input(code: number, g: JunoGlasses): void {
    // In a mode (translating, transcribing): a tap or a double tap ends it; held, it ends and listens.
    if (this.mode && (code === 8 || code === 9)) { void this.stopMode(); return; }
    if (this.mode && code === 6) void this.stopMode(true);
    g.log?.(`Juno: input ${code} (${this.state})`);
    if (code === 6) {
      this.from = g;
      g.audioReset?.();
      // Nothing that can hear (Whisper not downloaded, or still being prepared): said at once, on
      // the press, not after speaking for nothing.
      const deaf = missing("speech");
      if (deaf) {
        g.send(Uint8Array.of(L2.MIC, 0));
        this.from = g;
        // Said once and away after a few seconds (it stayed, its count going round 5-4-3 again
        // and again while the phone took longer): "Sono operativo" comes by itself when ready.
        this.fail(deaf, whisperLeft() !== null ? "info" : "warning", 6500);
        if (whisperLeft() !== null) this.toldToWait = true;
        return;
      }
      // The glasses turned the microphone on for this hold: nothing of the last one turns it off.
      this.mic = null;
      this.handsFree = false;
      this.stopTimers();
      // Let go, the glasses leave it on: closed here once the last words are in (finish).
      this.mic = on => g.send(Uint8Array.of(L2.MIC, on ? 1 : 0));
      this.heardSoFar = "";
      this.liveText = ""; this.liveFrom = 0; this.livePart = { text: "", end: 0 };
      this.parts = [];
      this.voice = 0;
      this.sentVoice = -1;
      this.spoke = false;
      this.handsFree = false;
      this.heldAt = Date.now();
      this.state = "listening";
      this.show();
    } else if (code === 7) {
      if (this.state !== "listening") return;
      if (Date.now() - this.heldAt < 300) {
        // Let go at once (a press, not a hold): it keeps listening, hands free, until a tap or a
        // pause after speaking. Held to speak, let go: done.
        this.freeHands(on => g.send(Uint8Array.of(L2.MIC, on ? 1 : 0)));
      } else this.finish();
    } else if (code === 8) {
      if (this.state === "listening" && this.handsFree) this.finish();
      // Tap: the next page (all of the message, never cut), away after the last.
      else if (SAID.has(this.state) && this.page + 1 < this.pageCount()) { this.page++; this.show(); this.hideLater(); }
      else if (SAID.has(this.state)) this.hide();
    } else if (code === 9) {
      if (this.state === "listening" && this.handsFree) { this.stopListening(); this.hide(); }
      // Double tap: the page before; on the first, away.
      else if (SAID.has(this.state) && this.page > 0) { this.page--; this.show(); this.hideLater(); }
      else if (this.state !== "thinking" && this.state !== "sending") this.hide();
    }
  }

  /** Listening with no bar held (the Juno app's tap): until a pause after speaking, or a tap. */
  listen(mic: (on: boolean) => void, g?: JunoGlasses): void {
    if (g) this.from = g;
    this.stopTimers();
    this.heardSoFar = "";
    this.liveText = ""; this.liveFrom = 0; this.livePart = { text: "", end: 0 };
    this.parts = [];
    this.voice = 0;
    this.sentVoice = -1;
    this.spoke = false;
    this.heldAt = Date.now();
    this.state = "listening";
    this.freeHands(mic);
    this.show();
  }

  /** Done listening, now (a tap): what was said, to be answered. */
  send(): void { if (this.state === "listening") this.finish(); }

  /** Stopped listening, nothing sent (a double tap). */
  cancel(): void {
    if (this.state !== "listening") return;
    this.stopListening();
    this.state = this.reply ? "answer" : "idle";
    this.show();
  }

  /**
   * Juno getting ready on the phone: the time left, at the top right of the lenses (where the
   * timer's countdown goes), with its sign. 0 takes it away. The glasses count it down themselves,
   * so this is said now and then, not every second.
   */
  private waitSent = -1;
  waiting(seconds: number): void {
    const left = Math.max(0, Math.round(seconds));
    // Said again when it is off by more than two seconds, or when it goes.
    if (left === this.waitSent || (left && Math.abs(left - this.waitSent) < 3 && this.waitSent > 0)) return;
    this.waitSent = left;
    const msg = Uint8Array.from([L2.WAIT, left & 255, left >> 8, 0]);
    for (const g of [...this.glasses].filter(x => x.connected)) g.send(msg);
  }

  /**
   * Juno is doing something: its sign alive at the top right of the lenses, wherever the user is
   * and whether or not its panel is up — so it is never a question whether anything is happening.
   * Said again every two seconds; the glasses take it away by themselves if the app goes quiet.
   */
  private busyTimer: ReturnType<typeof setInterval> | null = null;
  /**
   * Who is busy right now, by name: a question being answered, and the app bringing in what it
   * needs are two of them, and the sign stays up while either does. With one flag between them the
   * download finishing took the sign away mid-question, and nothing said Juno was still working.
   */
  private busyFor = new Set<string>();
  /** The same sign while the app is bringing in what it needs (the models, the first time). */
  working(on: boolean): void { this.hold("setup", on); }
  private busy(on: boolean): void { this.hold("asking", on); }
  private hold(who: string, on: boolean): void {
    if (on) this.busyFor.add(who); else this.busyFor.delete(who);
    const any = this.busyFor.size > 0;
    const send = () => {
      const msg = Uint8Array.from([L2.WAIT, any ? 6 : 0, 0, 1]);
      for (const g of [...this.glasses].filter(x => x.connected)) g.send(msg);
    };
    if (this.busyTimer) { clearInterval(this.busyTimer); this.busyTimer = null; }
    send();
    if (any) this.busyTimer = setInterval(send, 2000);
  }

  /**
   * The app left the screen with a question in flight on the phone's own model: it is dropped and
   * said, not left on THINKING for ever. Coming back to a Juno stuck there, with nothing else
   * possible until it was force-closed, is worse than asking again — and the memory goes with it.
   */
  leftScreen(): void {
    if (this.state !== "thinking") return;
    this.from?.log?.("Juno: the app left the screen: the question is dropped");
    this.asking++;
    void platform().deviceStopChat?.().catch(() => {});
    this.stopTimers();
    this.busy(false);
    this.fail(DROPPED[this.lang()], "info", 6000);
  }

  /** The next page of the answer: false when there is none. */
  nextPage(): boolean {
    if (this.state !== "answer" || this.page + 1 >= this.pageCount()) return false;
    this.page++;
    this.show();
    this.hideLater();
    return true;
  }

  private freeHands(mic: (on: boolean) => void): void {
    this.handsFree = true;
    this.mic = mic;
    mic(true);
    this.quietTimer = setInterval(() => {
      const now = Date.now();
      if ((this.spoke && now - this.loudAt > 1800) || now - this.heldAt > 20_000) this.finish();
    }, 200);
  }

  /** The microphone, while it listens (L2_AUDIO). */
  audio(pcm: Int16Array): boolean {
    if (this.mode) {
      this.segmenter?.push(pcm);
      const rms = level(pcm) * 8000;
      const l = Math.max(0, Math.min(1, (20 * Math.log10(rms + 1) - 42) / 30));
      this.voice = Math.max(l, this.voice * 0.8);
      const now = Date.now();
      if (Math.abs(this.voice - this.sentVoice) > 0.08 && now - this.voiceAt > 150) {
        this.sentVoice = this.voice;
        this.voiceAt = now;
        this.show();
      }
      return true;
    }
    if (this.state !== "listening" && this.state !== "sending") return false;
    const now = Date.now();
    this.heardAt = now;
    this.parts.push(pcm);
    this.partial(now);
    // How loud, as the ear hears it (decibels): a voice moves the bars, the room's hum hardly.
    const rms = level(pcm) * 8000;
    const l = Math.max(0, Math.min(1, (20 * Math.log10(rms + 1) - 42) / 30));
    if (l > 0.3) { this.loudAt = now; this.spoke = true; }
    this.voice = Math.max(l, this.voice * 0.8);
    if (this.state === "listening" && Math.abs(this.voice - this.sentVoice) > 0.08 && now - this.voiceAt > 150) {
      this.sentVoice = this.voice;
      this.voiceAt = now;
      this.show();
    }
    return true;
  }

  get listening(): boolean { return this.state === "listening" || this.state === "sending"; }

  private stopListening(): void {
    if (this.quietTimer) clearInterval(this.quietTimer);
    this.quietTimer = null;
    this.mic?.(false); // the microphone off (the glasses left it on, or hands free)
    this.mic = null;
    this.handsFree = false;
  }

  private finish(): void {
    if (this.state !== "listening") return;
    // A moment more of the microphone (the last syllable on its way), then off.
    const mic = this.mic;
    this.mic = null;
    this.stopListening();
    if (mic) setTimeout(() => mic(false), 800); // the last syllable, after letting go
    this.state = "sending"; // the last pieces may still be on their way
    this.from?.log?.(`Juno: let go after ${Date.now() - this.heldAt} ms, ${this.parts.length} pieces so far`);
    whenQuiet(() => this.heardAt, () => {
      const pcm = concat(this.parts);
      this.parts = [];
      void this.heard(pcm);
    }, 450, 3500); // the microphone stays on 0.5 s after letting go, and what waited on Bluetooth comes too
  }

  /** What it hears, written as it listens: the audio so far, recognized again every second or so. */
  heardSoFar = "";
  /** The live text's windows: the words kept, where the window now starts, its last words. */
  private liveText = "";
  private liveFrom = 0;
  private livePart = { text: "", end: 0 };
  /** The last listening's audio, as it reached the phone (the Juno page plays it back). */
  lastPcm: Int16Array | null = null;
  private partialAt = 0;
  private partialBusy = false;
  /** How long the last live pass took, and when one was too slow. */
  private partialMs = 0;
  private partialSlowAt = 0;
  private partial(now: number): void {
    // Spaced by how long they take (never back to back: the sentence would wait behind one); none
    // for a while after one too slow (Whisper on the CPU, the phone locked): the phone kept free
    // for the sentence itself, which then starts at once.
    if (this.state !== "listening" || this.partialBusy || now - this.partialAt < Math.max(900, this.partialMs * 1.5)) return;
    // One slow pass puts the live words aside for half a minute, not two: before the chip was ready
    // every pass took twenty seconds, so they were off for good and nothing was written while
    // speaking. Half a minute is enough to keep the phone free, and it comes back by itself.
    if (this.partialMs > 2500 && now - this.partialSlowAt < 30_000) return;
    const samples = this.parts.reduce((n, p) => n + p.length, 0);
    if (samples < 16000 * 0.8 || missing("speech")) return;
    this.partialBusy = true;
    this.partialAt = now;
    const listening = this.heldAt;
    // A window of the sound, never all of it again each time (a long sentence kept the phone busy):
    // past 8 s the last window's words are kept as they are and a new window starts where it ended.
    const all = concat(this.parts);
    if (all.length - this.liveFrom > 16000 * 8 && this.livePart.end > this.liveFrom) {
      this.liveText = `${this.liveText} ${this.livePart.text}`.trim();
      this.liveFrom = this.livePart.end;
    }
    const from = this.liveFrom, end = all.length;
    transcribe(all.subarray(from), this.hears(true), true)
      .then(t => {
        this.partialMs = Date.now() - now;
        if (this.partialMs > 2500) this.partialSlowAt = Date.now();
        this.from?.log?.(`Juno: live text in ${((Date.now() - now) / 1000).toFixed(1)} s: "${t.text.slice(0, 40)}"`);
        if (listening !== this.heldAt || this.state !== "listening" || !t.text) return;
        if (from === this.liveFrom) this.livePart = { text: t.text, end };
        this.heardSoFar = `${this.liveText} ${t.text}`.trim();
        this.show();
      })
      .catch(() => {})
      .finally(() => { this.partialBusy = false; });
  }

  private async heard(pcm: Int16Array): Promise<void> {
    const l = this.lang();
    const c = this.from?.audioCount?.();
    if (c && c.received) {
      lastAudio.seconds = c.received * 0.02;
      lastAudio.lostPct = Math.round((100 * c.lost) / (c.received + c.lost));
      lastAudio.at = Date.now();
      this.from?.log?.(`Juno: ${lastAudio.seconds.toFixed(1)} s of audio, ${c.lost} pieces lost (${lastAudio.lostPct}%)`);
    }
    this.lastPcm = pcm;
    const secs = (pcm.length / 16000).toLocaleString(l, { maximumFractionDigits: 1 });
    const say = (k: keyof typeof SOUND, extra = "") => SOUND[k][l].replace("{s}", secs).replace("{e}", extra);
    const lack = missing("speech");
    if (lack) return this.fail(lack, whisperLeft() !== null ? "info" : "warning");
    // Said plainly, so it is clear where it stops: no sound at all from the glasses, sound too
    // short, or sound that the phone did not turn into words.
    if (!pcm.length) return this.fail(say("none"), "warning");
    if (pcm.length < 16000 * 0.3) return this.fail(say("short"), "warning");
    this.state = "thinking";
    this.doing = "";
    this.show();
    try {
      // A partial still running: the phone recognizes one at a time; wait for it (2 s at most).
      for (let i = 0; this.partialBusy && i < 40; i++) await new Promise(r => setTimeout(r, 50));
      // Never waiting for ever on the phone's recognizer.
      const late = (ms: number) => new Promise<never>((_, no) => setTimeout(() => no(new Error(say("slow"))), ms));
      // The language chosen in the app first (Settings → Language: Italian, English, Spanish,
      // French, German, Portuguese), every way the phone has; no words in it: every language.
      const t0 = Date.now();
      // What was heard while still listening, when it covers the sentence: used as it is (no second
      // pass: the answer starts at once). It covers it when what came after it is silence (the
      // breath before letting go) or almost nothing.
      const tail = pcm.subarray(Math.min(pcm.length, this.livePart.end));
      const covered = this.livePart.text && this.livePart.end > this.liveFrom &&
        (tail.length < 16000 * 0.35 || (tail.length < 16000 * 1.5 && level(tail) < 0.03));
      let t: { text: string; language?: string; error?: string };
      if (covered) {
        t = { text: `${this.liveText} ${this.livePart.text}`.trim() };
        this.from?.log?.(`Juno: heard while listening (${(tail.length / 16000).toFixed(1)} s after it, quiet): "${t.text.slice(0, 60)}"`);
      } else {
        // Only the last stretch again (from where the words kept so far end), not all of it.
        const from = this.liveText ? this.liveFrom : 0;
        const r = await Promise.race([transcribe(pcm.subarray(from), this.hears()), late(60_000)]);
        t = { ...r, text: `${from ? this.liveText : ""} ${r.text}`.trim() };
        this.from?.log?.(`Juno: heard in ${((Date.now() - t0) / 1000).toFixed(1)} s (${((pcm.length - from) / 16000).toFixed(1)} s of sound): "${t.text.slice(0, 60)}"`);
      }
      if (!t.text) t = await Promise.race([transcribe(pcm, "auto"), late(60_000)]).catch(() => t);
      if (t.language) this.heardLang = t.language.slice(0, 2);
      if (!t.text) return this.fail(say("words", t.error ? ` (${t.error})` : ""), t.error ? "error" : "warning");
      // What it heard, on show while it thinks: the user sees at once if it misheard.
      this.heardSoFar = t.text;
      this.show();
      await this.think(t.text, true);
    } catch (e) {
      this.fail((e as Error).message);
    }
    void l;
  }

  /** What Juno listens for. */
  private hears(_quick = false): string {
    // The user's language, every way the phone has (as in 0.43, which worked); trying six
    // languages at once for each sentence left Juno with nothing.
    return config().ai.me || "it";
  }
  /** The language of the last thing heard. */
  private heardLang = "";

  private lang(): Lang {
    return lang(config().ai.me || "it");
  }

  /**
   * Who Juno is and where it runs, for the model: the user's agent in the glyphOS app, on their
   * phone, running their G1; every version; each arm as it is now; the phone; who listens and who
   * answers; the apps; the date and the place; what the user asked it to remember; what they asked
   * before on the subject. So a question about the glasses is answered about these glasses.
   */
  /**
   * What Juno knows of where it runs and how it works: the same at every question (it changes with
   * an update, the apps, the settings), so it goes with the instructions, which the phone's model
   * reads once and keeps (LocalLLM's prefix), not again at each question (it was most of the wait).
   */
  private stableContext(l: Lang): string {
    const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
    const ios = /iPhone OS (\d+)_(\d+)/.exec(ua);
    const android = /Android ([\d.]+)/.exec(ua);
    const device = ios ? `an iPhone, iOS ${ios[1]}.${ios[2]}` : android ? `an Android phone, Android ${android[1]}` : platform().kind === "desktop" ? "a computer (the glyphOS runtime, Node)" : "a phone";
    const e = engines();
    const apps = this.modules().map(a => a.name).filter(n => n !== "Juno").map(n => appName(n, l) !== n ? `${n} ("${appName(n, l)}")` : n);
    return [
      "# Where you run (facts, use them; never invent others)",
      `You are Juno, the user's personal agent. You run inside the glyphOS app on the user's phone (${device}), and you run glyphOS, the user's own operating system on their Even Realities G1 smart glasses. glyphOS has one version for the app and the glasses' firmware together${this.appVersion ? `: this app is glyphOS ${this.appVersion}; the glasses should run the same` : ""}.`,
      `The glasses' microphone is on the right arm; the user holds a touch bar to talk to you (or writes in the app's Juno page). Speech is recognized by ${e.speech}; you answer with ${e.chat}.`,
      `glyphOS apps: ${apps.join(", ") || "none loaded"}. The glasses show two pages, the Dashboard and Status; apps open by you or from the phone.`,
      "The glyphOS app has: Settings (language; Juno's resources: the AI model and the transcription model, both on this phone or on a computer at home, never online; Home: the user's own appliances, television and router, for those who have them; Glasses: each arm's version, battery, display, touch bar, and its log to copy), a page per app, your page with the chat and your memory. There is no other privacy setting in glyphOS; on the iPhone, the microphone and speech recognition permissions are in iPhone Settings → glyphOS.",
      "For anything about glyphOS, the glasses, the microphone, the app or you: answer from these facts (and suggest asking you «funziona tutto?», or Settings → Glasses), never with generic advice for other systems (Windows, Microsoft, blogs).",
      "The touch bars: the right one held talks to you, the left one held goes back (to the app's page, then the Dashboard). Never tell the user to hold a bar to restart the glasses: it does not. Something stuck: close the glyphOS app and open it again (it resets the glasses' panel and microphone).",
      "# How you work",
      "Understand what the user wants from the whole sentence and the context (what is on the glasses, what they asked before). Reason, then act: call the tools that do it, several if needed (look before you change: the layout in the context says what is where). If the request is unclear or could mean two things, ask one short question instead of guessing. After an action, say in one sentence what you did. A greeting is answered as a person would, with a greeting back; never comment on how the user spoke. Search the web only when the answer needs facts you do not have.",
      "Each question comes with its context first: the time and place, the glasses now, the Dashboard and the user's settings, what they asked you to remember.",
    ].join("\n");
  }

  /** The app's version (for the stable facts: it changes only with an update). */
  private appVersion = "";

  /** What changes from one question to the next: a few lines, read with the question. */
  private async context(question: string, l: Lang): Promise<string> {
    const f = await currentFacts();
    if (f?.app) this.appVersion = f.app;
    const arm = (side: "L" | "R") => {
      const a = f?.arms[side];
      if (!a?.connected) return `${side === "L" ? "left" : "right"} arm not connected`;
      const issues = [a.touchErr ? `touch bar error ${a.touchErr}` : "", a.panelOk === false ? "display not answering" : ""].filter(Boolean).join(", ");
      return `${side === "L" ? "left" : "right"} arm glyphOS ${a.version ?? "?"}, battery ${a.battery ?? "?"}%${issues ? `, ${issues}` : ""}`;
    };
    const mine = (await facts()).map(x => `- ${x.question}`).join("\n");
    const before = (await recall(question.split(/\s+/).filter(w => w.length > 4).slice(0, 3).join(" "))).filter(x => !x.fact && x.answer).slice(0, 3)
      .map(x => `- ${new Date(x.at).toISOString().slice(0, 10)}: "${x.question}" → ${x.answer.slice(0, 160)}`).join("\n");
    return [
      "# Context",
      `Now: ${new Date().toLocaleString(l, { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })}, in ${config().weather.place}.`,
      f ? `The glasses: ${f.connected ? `connected; ${arm("L")}; ${arm("R")}` : "not connected"}.` : "",
      settingsText(),
      mine ? `What the user asked you to remember:\n${mine}` : "",
      before ? `What the user asked you before on this:\n${before}` : "",
    ].filter(Boolean).join("\n");
  }

  /** The apps' modules (their part in Juno: api.ts JunoAbility). */
  private modules(): App[] {
    const g = this.from && this.from.connected ? this.from : [...this.glasses][0];
    return g?.modules ?? [];
  }

  /** "Cosa sai fare?": what Juno itself does, and what each app adds, a line each. */
  private help(l: Lang): Done {
    const pick = (x: { en: string[] } & Partial<Record<string, string[]>>) => x[l] ?? x.en;
    const items: string[] = [...pick(OWN)];
    for (const app of this.modules()) {
      if (!app.juno || app.name === "Juno") continue;
      const name = appName(app.name, l);
      const says = app.juno.say ? pick(app.juno.say).slice(0, 1).map(x => `«${x}»`).join(", ") : "";
      for (const d of pick(app.juno.does)) items.push(`${name}: ${d}${says ? ` (${says})` : ""}`);
    }
    return { answer: HELP_INTRO[l], visual: { kind: "list", items }, tags: ["aiuto"] };
  }

  /** An app's own commands (its `juno.handle`), before Juno's. */
  private async fromApps(question: string, l: Lang): Promise<Done | null> {
    for (const app of this.modules()) {
      const r = await app.juno?.handle?.(question, l).catch(() => null);
      if (r) return { answer: r.answer, visual: r.visual, tags: [...(r.tags ?? []), app.name.toLowerCase()], open: r.open ? app.name : undefined };
    }
    return null;
  }

  /** "Cosa le avevo chiesto su Nvidia?", "cerca nella memoria …": what it kept. */
  private async fromMemory(question: string, l: Lang): Promise<Done | null> {
    // "Ricordati che…": a fact about the user, kept for ever, in every answer's context.
    const keep = REMEMBER.exec(question.trim());
    if (keep) {
      const fact = (keep[1] ?? keep[2]).replace(/[.!]+$/, "").trim();
      await remember({ question: fact, answer: "", tags: tagsFor(fact, ["ricordo"]), fact: true });
      return { answer: KEPT[l].replace("{f}", fact), tags: ["ricordo"] };
    }
    // "Cosa sai di me?": those facts, as a list.
    if (ABOUT_ME.test(question.trim())) {
      const all = await facts();
      if (!all.length) return { answer: NO_FACTS[l], tags: ["ricordo"] };
      return { answer: FACTS_INTRO[l], visual: { kind: "list", items: all.map(f => f.question) }, tags: ["ricordo"] };
    }
    const m = MEMORY.exec(question.trim());
    if (!m) return null;
    const about = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? "").replace(/[?.!]+$/, "").trim();
    const found = (await recall(about)).filter(x => x.question !== question).slice(0, 6);
    if (!found.length) return { answer: MEM_NONE[l].replace("{q}", about || "—"), tags: ["memoria"] };
    const when = (t: number) => new Date(t).toLocaleString(l, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    return { answer: (found.length === 1 ? MEM_ONE[l] : MEM_FOUND[l]).replace("{n}", String(found.length)), visual: { kind: "list", items: found.map(x => `${when(x.at)} · ${x.question}`) }, tags: ["memoria"] };
  }

  private apps(): string[] {
    const g = this.from && this.from.connected ? this.from : [...this.glasses].find(x => x.connected);
    // Not Juno itself ("ciao Juno" opened it): it is not an app to open, it is the one opening them.
    return (g?.appNames ?? []).filter(n => n !== "Assistant" && n !== "Juno");
  }

  private modeAsked: "translate" | "transcribe" | null = null;

  /**
   * Juno's own tools for the model: its memory, the apps' own commands (each app reads the request
   * its own way), translating or writing down what it hears.
   */
  private ownTools(l: Lang, asked: (m: "translate" | "transcribe") => void): Tool[] {
    const apps = this.modules().filter(a => a.juno?.handle);
    return [
      { name: "remember_fact", description: "Keep a fact about the user for ever (when they ask you to remember something).",
        parameters: { type: "object", properties: { fact: { type: "string" } }, required: ["fact"] },
        run: async a => { const f = String(a.fact); await remember({ question: f, answer: "", tags: tagsFor(f, ["ricordo"]), fact: true }); return `Kept: ${f}`; } },
      { name: "search_memory", description: "What the user asked you before, and what you answered (with dates): to recall a past question.",
        parameters: { type: "object", properties: { about: { type: "string" } }, required: ["about"] },
        run: async a => {
          const found = (await recall(String(a.about))).slice(0, 6);
          return found.length ? found.map(x => `${new Date(x.at).toISOString().slice(0, 16)} «${x.question}» → ${x.answer.slice(0, 200)}`).join("\n") : "Nothing found.";
        } },
      ...(apps.length ? [{ name: "app_command",
        description: `Ask one of the glasses' apps to do something of its own, with the request in the user's words. Apps: ${apps.map(a => `${a.name} (${(a.juno!.does.en ?? []).join("; ")})`).join(" | ")}.`,
        parameters: { type: "object", properties: { app: { type: "string", enum: apps.map(a => a.name) }, request: { type: "string" } }, required: ["app", "request"] },
        run: async (a: Record<string, any>) => {
          const app = apps.find(x => x.name === a.app);
          const r = await app?.juno?.handle?.(String(a.request), l).catch(() => null);
          if (!r) return `${a.app} could not do that.`;
          if (r.open && app) this.toOpenLater = app.name;
          return r.answer + (r.visual ? `\n${visualText(r.visual)}` : "");
        } } satisfies Tool] : []),
      ...(platform().openPhoneApp ? [{
        name: "open_phone_app",
        description: "Open another app on the user's phone by name (WhatsApp, Instagram, Spotify, Maps, Mail…), when the user asks for it. Not for the glasses' own apps: those are open_app.",
        parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
        run: async (a: Record<string, any>) => {
          const name = String(a.name ?? "").trim();
          if (!name) return "No app named.";
          // Off the glasses and onto the phone: the user's own yes opens it, never the model's word.
          askFirst("phoneApp", async () => {
            const ok = await platform().openPhoneApp!(name).catch(() => false);
            return { answer: ok ? PHONE_APP[l].replace("{a}", name) : `${name} did not open: it may not be installed on the phone.` };
          });
          return `NOT DONE YET. Nothing on the phone is opened without the user's yes. Ask them, word for word, and say nothing else: "${PHONE_APP_ASK[l].replace("{a}", name)}"`;
        },
      } as Tool] : []),
      { name: "show_card",
        description: "Draw something with your answer, over the whole lens: a table (columns, rows), a list (items), bars or a line chart (labels/values or points), a recipe (ingredients, steps), facts (labels and values). Use it whenever data, steps or a comparison are clearer drawn than said; then answer in one short sentence.",
        parameters: { type: "object", properties: {
          layout: { type: "string", enum: ["table", "list", "bars", "line", "recipe", "facts"] },
          title: { type: "string" },
          columns: { type: "array", items: { type: "string" } },
          rows: { type: "array", items: { type: "array", items: { type: "string" } } },
          items: { type: "array", items: { type: "string" }, description: "list items; for facts \"label: value\"" },
          labels: { type: "array", items: { type: "string" } },
          values: { type: "array", items: { type: "number" } },
          points: { type: "array", items: { type: "number" } },
          unit: { type: "string" },
          from: { type: "string" }, to: { type: "string" },
          ingredients: { type: "array", items: { type: "string" } },
          steps: { type: "array", items: { type: "string" } },
        }, required: ["layout"] },
        run: async a => {
          const v = cardOf(a);
          if (!v) return "Nothing to draw: give the data for that layout.";
          this.cardVisual = tidy(v);
          return "Drawn on the lenses.";
        } },
      { name: "live_mode", description: "translate: opens the Translator, which starts at once and writes what people around say as subtitles in the user's language, on and on until the user stops it (\"start translating\", \"translate what they say\"). transcribe: writes what is said down into a note, until the user taps. For live captions in the speaker's own language (\"open the captions\", \"subtitles\") use open_app with Captions instead.",
        parameters: { type: "object", properties: { mode: { type: "string", enum: ["translate", "transcribe"] } }, required: ["mode"] },
        run: async a => { const m = a.mode === "transcribe" ? "transcribe" : "translate"; asked(m); this.modeAsked = m; return "Starting."; } },
    ];
  }
  private toOpenLater = "";
  /** What the model drew (show_card): the answer's visual. */
  private cardVisual: Visual | null = null;

  /** A question, said or typed: the answer on the glasses, and to the phone. */
  async think(question: string, spoken = false): Promise<void> {
    // Its name as the recognizer writes it ("Giuno", "Giugno", "Iuno"): Juno.
    question = question.replace(GREET_NAME, "$1$2Juno").replace(NAME, "Juno");
    this.from?.log?.(`Juno: asked «${question.slice(0, 100)}»`);
    // "Ciao Juno, apri Borsa": the request, without the greeting before it (alone, it is a greeting).
    const bare = question.replace(/^(?:(?:ciao|ehi|eh|hey|ei|ok|okay|senti|scusa|salve|buongiorno|buonasera|hola|hello|hi|salut|bonjour|hallo|olá|ola)[\s,]+)*juno\b[\s,.:;!]*/i, "").trim();
    if (bare && bare !== question.trim() && !greeting(question, this.lang())) question = bare;
    // Something else was asked while the last answer was still being written: it is dropped, so it
    // stops holding the phone (a question waited two and a half minutes behind the one before it).
    if (this.state === "thinking") {
      this.from?.log?.("Juno: a new question: the one before it is dropped");
      void platform().deviceStopChat?.().catch(() => {});
    }
    const mine = ++this.asking;
    const l = this.lang();
    this.stopTimers();
    // The phone compiling Whisper for its chip (minutes, once): nothing else can run beside it —
    // the model is out of its memory for the whole of it — so the wait is said and the question is
    // not taken. Letting it through would load the model back and have iOS close the app.
    if (whisperDoing() === "ane") {
      const wait = missing("speech");
      if (wait) { this.from?.log?.("Juno: the chip is being got ready: not asked"); this.fail(wait, "info", 12_000); return; }
    }
    this.draft = [];
    this.state = "thinking";
    this.doing = "";
    this.show();
    this.busy(true);
    // Nothing after three minutes: said, rather than leaving the panel on THINKING for ever (the
    // phone's model off screen took two minutes for one question).
    const tooLong = setTimeout(() => {
      if (mine === this.asking && this.state === "thinking") this.fail(TOO_LONG[l], "warning", 10_000);
    }, 180_000);
    let toOpen = "";
    let link: { label: string; url: string } | undefined;
    let visual: Visual | undefined;
    let tags: string[] = [];
    this.cardVisual = null;
    try {
      const apps = this.apps();
      let answer = "";
      drafted.link = null;
      // "Cosa sai fare?": everything, from what each app says it adds (api.ts, JunoAbility).
      // "Cosa le avevo chiesto su Nvidia?": its memory. Then the apps' own commands, then Juno's.
      if (CAPTIONS_ON.test(question.trim()) && this.apps().some(a => a === "Captions")) {
        this.from?.log?.("Juno: Captions, opened and listening");
        this.stopTimers();
        this.hide();
        this.target().forEach(x => x.open("Captions"));
        return;
      }
      if (TRANSLATE_ON.test(question.trim()) || TRANSCRIBE_ON.test(question.trim())) {
        this.startMode(TRANSLATE_ON.test(question.trim()) ? "translate" : "transcribe", l);
        return;
      }
      // Only a reply to Juno's own question ("La apro in Mail?" "sì") is taken as it is; everything
      // else the model reasons on, whole, and does with its tools (no words picked out: "il 25
      // dicembre" was taken for a town, "WhatsApp" for not a greeting).
      const done = awaiting() ? await command(question, l, apps) : null;
      this.from?.log?.(`Juno: ${done ? `own answer (${(done.tags ?? []).join(",") || "command"})` : "to the model"}`);
      if (done) {
        answer = done.answer;
        toOpen = done.open ?? "";
        link = done.link;
        visual = done.visual;
        tags = done.tags ?? [];
      } else {
        const lack = missing("chat");
        if (lack) throw new Error(lack);
        // The facts first, from the web: what the model answers from (not for glyphOS itself:
        // that is in Juno's context, and the web knows other microphones, other apps).
        // No web ahead of it: the model searches when the question needs it (web_search), and
        // answers at once when it does not (a greeting, a command, the glasses).
        const facts = "";
        // The context (now, the glasses, the Dashboard, the memory) with the question, not in the
        // instructions: those (and the tools) stay the same all day, and the phone's model reads them
        // once, not again at each question.
        const content = `${await this.context(question, l)}\n\n${userTurn(question, l)}` + (facts ? `\n\n${FACTS[l]}\n${facts}` : "");
        const turns: Turn[] = [...this.history.slice(-6), { role: "user", content }];
        const open = (name: string) => { toOpen = name; };
        let mode: "translate" | "transcribe" | null = null;
        // The apps by the names the user knows them by ("Borsa" is Stocks): "apri la borsa" was not understood.
        const tools = [...assistantTools([...apps, "Dashboard"], open, a => appName(a, l)), ...skillTools(l), ...this.ownTools(l, m => { mode = m; })];
        // What it is doing now (the phone's Juno page shows it); the panel stays on THINKING.
        const progress = (tool: string) => { this.doing = tool; };
        // The instructions, the tools and the stable facts: the same at every question (read once).
        const system = `${systemPrompt(l, new Date(), tools.length > 0, false)}\n\n${this.stableContext(l)}`;
        const asked0 = Date.now(), size = system.length + turns.reduce((n, t) => n + String(t.content).length, 0);
        // The answer on the lenses as it is written (a few words at a time), not after the whole of it.
        let shownAt = 0;
        // What it really did: each tool that ran. An answer that says it did something ("apro la
        // Borsa", "ho messo il meteo") with no tool run is not shown as it is (it said "visualizzo
        // l'app della borsa" and opened nothing).
        const ran: string[] = [];
        // What the tools that change things answered, in the user's language: the truth of what was done.
        const saidByTools: string[] = [];
        for (const t of tools) {
          const run = t.run;
          t.run = async a => {
            ran.push(t.name);
            const out = await run(a);
            this.from?.log?.(`Juno: ${t.name}(${JSON.stringify(a ?? {}).slice(0, 90)}) -> ${String(out).replace(/\s+/g, " ").slice(0, 110)}`);
            if (SAYS_ITSELF.has(t.name) && out && !/^(No |Nothing found|could not)/i.test(out)) saidByTools.push(out.split("\n")[0]);
            return out;
          };
        }
        // On the phone's own model: what the request is about first (SUBJECTS), then its tools only.
        const allTools = tools.slice();
        let subjectWord = "other";
        if (config().ai.chat.provider === "device" && !awaiting()) {
          const t0 = Date.now();
          const word = subjectWord = (await chat(subjectAsk(new Set(tools.map(t => t.name))), [...this.history.slice(-2), { role: "user", content: question }], [], undefined, undefined, "quick").catch(() => ""))
            .toLowerCase().match(/[a-z]+/g)?.find(w => w in SUBJECTS) ?? "other";
          // A recipe, a table, a chart asked for: whatever the subject, show_card is among the tools.
          const names = [...SUBJECTS[word].tools, ...(DRAWN_ASK.test(question) ? ["show_card"] : [])];
          if (names.length) {
            const few = tools.filter(t => names.includes(t.name));
            if (few.length) tools.splice(0, tools.length, ...few);
          }
          this.from?.log?.(`Juno: about ${word} (${tools.length} tools, ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
        }
        // Off screen (the phone in a pocket, the user on another app) there is no Metal: the short
        // way round, the small model, fewer rounds — the long one takes minutes there.
        const screen = await platform().deviceOnScreen?.().catch(() => true) ?? true;
        // A subject with tools of its own (the fridge, the weather, a list) needs the model that calls
        // them: the small one answered "the fridge is in express mode, the minimum is 0 degrees"
        // without asking the fridge anything ("mi modifichi la temperatura del frigo a 5 gradi?").
        const effort = !screen ? "quick" : subjectWord !== "other" ? "deep" : effortOf(question);
        const show = (text: string) => {
          if (mine !== this.asking || Date.now() - shownAt < 150) return;
          shownAt = Date.now();
          this.writing(cleanAnswer(text));
        };
        let raw = await chat(system, turns, tools, progress, show, effort);
        // The small model with nothing to say (or lost): the larger one, at once. Not off screen,
        // where the larger one on the processor alone would take minutes.
        if (screen && effort === "quick" && (!cleanAnswer(raw.replace(/<\/?tool_call>/g, "")).trim() || /could not finish/i.test(raw))) {
          this.from?.log?.("Juno: the quick model had no answer: the larger one");
          raw = await chat(system, turns, tools, progress, show, "deep");
        }
        const per = lastRoundsMs();
        this.from?.log?.(`Juno: ${effort === "quick" ? "quick" : "deep"} request${screen ? "" : ", off screen"}` +
          `${ran.length ? `, did: ${ran.join(", ")}` : ""}${per.length ? `, rounds ${per.map(x => (x / 1000).toFixed(1)).join(" + ")} s` : ""}`);
        const acted = ran.some(n => !READ.includes(n));
        const asksQuestion = (x: string) => /\?\s*$/.test(cleanAnswer(x));
        const claimed = !acted && (CLAIMS.test(raw) || (DO_VERBS.test(question) && !asksQuestion(raw))) && !textToolCall(raw, tools);
        // Off screen there is no second round to spare (the processor alone takes minutes): an
        // answer that claims what it did not do is not shown as it is, it says it could not.
        if (!screen && claimed) raw = NOT_DONE[l];
        if (screen && claimed) {
          // Asked to do something, or said it did, and did nothing ("Comprendo", the Dashboard left
          // half done): asked once more to do it for real, or to say it cannot.
          this.from?.log?.("Juno: nothing done for a request to do something: asked again");
          const fix: Turn = { role: "user", content: `${content}\n\n(You answered "${raw.slice(0, 200)}" but called no tool, so nothing happened. Do what the user asked now, with the tools (all of it, every part). If no tool can do it, say plainly that you cannot.)` };
          raw = await chat(system, [...this.history.slice(-6), fix], allTools, progress, show, "deep");
          if (!ran.some(n => !READ.includes(n)) && !asksQuestion(raw)) raw = NOT_DONE[l];
        }
        this.from?.log?.(`Juno: answered in ${((Date.now() - asked0) / 1000).toFixed(1)} s (${size} characters asked, ${tools.length} tools${facts ? ", web" : ""})`);
        // Something was done: what the tools said they did is the answer (true by construction), and
        // a question of the model's after it ("Vuole anche…?"); its own words about it are not
        // needed ("Comprendo", with half of it done, said nothing).
        if (saidByTools.length) {
          const ask = cleanAnswer(raw.replace(/<tool_call>[\s\S]*?<\/tool_call>/g, "")).split(/(?<=[.!])\s+/).filter(x => x.trim().endsWith("?")).join(" ");
          raw = [...new Set(saidByTools)].join(" ") + (ask ? ` ${ask}` : "");
        }
        // A small model that writes the tool call as text ("web_search {"query": ...}") instead of
        // calling it: called here, and the model asked again with what it returned.
        const asked = textToolCall(raw, tools);
        if (asked) {
          this.doing = asked.tool.name;
          const result = await asked.tool.run(asked.args).catch(e => `Error: ${(e as Error).message}`);
          const facts: Turn = { role: "user", content: `${userTurn(question, l)}\n\n${String(result).slice(0, 3000)}` };
          const after = cleanAnswer(await chat(system, [...this.history.slice(-6), facts]));
          // Drawn here too, as when no tool ran: a recipe and a forecast came back as a wall of
          // words with nothing on the lenses, because this way out never looked.
          const got = fromText(after);
          visual = this.cardVisual ?? weatherVisual(l) ?? (got.visual && tidy(got.visual)) ?? undefined;
          answer = cleanAnswer(got.text) || (visual ? " " : after);
          this.cardVisual = null;
        } else {
          // Numbered lines, a Markdown table: drawn, not said in a row.
          const got = fromText(raw);
          visual = this.cardVisual ?? weatherVisual(l) ?? (got.visual && tidy(got.visual));
          this.cardVisual = null;
          answer = cleanAnswer(got.text) || (visual ? " " : "");
        }
        if (facts) tags.push("web");
        // Nothing worth showing (a scrap of a tool call): once more, without tools — on screen only,
        // where a round costs a second, not a minute.
        if (!answer && screen) answer = cleanAnswer(await chat(system, turns));
        // Its notes to itself instead of an answer ("Chiedi all'utente se intendeva via Genova",
        // "Chiedimi se ti riferisci a…"): said again by the model, to the person, in a sentence or two.
        if (answer && screen && ABOUT_USER.test(answer)) {
          this.from?.log?.("Juno: it spoke about the user, not to him: said again");
          const again: Turn[] = [...turns, { role: "assistant", content: answer }, { role: "user", content:
            "(That was a note to yourself, not an answer. Say it to me directly, in my language, formally, in one or two sentences: " +
            "what you could not find or do, and the one question you need answered, if any. Never mention \"the user\".)" }];
          const fixed = cleanAnswer(await chat(system, again).catch(() => ""));
          answer = fixed && !ABOUT_USER.test(fixed) ? fixed : NOT_DONE[l];
        }
        // About something else (the weather to "why is the sky blue"): not shown.
        if (answer && offTopic(question, answer)) answer = "";
        // In another language (small models drift into English): put into the right one, or not shown.
        if (answer && notIn(answer, l)) {
          const from = languageOf(answer) ?? (l === "en" ? "it" : "en");
          answer = cleanAnswer(await translate(answer, l, l, from).then(t => t.text).catch(() => ""));
          if (notIn(answer, l)) answer = "";
        }
        if (!answer.trim() && !visual) answer = say(question.trim().split(/\s+/).length <= 2 ? "unclear" : "noAnswer", l);
        link = drafted.link ?? undefined;
      }
      if (mine !== this.asking) return;
      if (this.modeAsked) {
        const m = this.modeAsked;
        this.modeAsked = null;
        this.startMode(m, l);
        return;
      }
      answer = answer.trim();
      // Not understood: it says what it heard, so a word misheard shows.
      if (spoken && (answer === say("unclear", l) || answer === say("noAnswer", l))) answer = HEARD[l].replace("{q}", question.trim());
      this.question = question;
      this.reply = answer;
      const said = visual ? `${answer}\n${visualText(visual)}`.trim() : answer;
      // Short in the talk kept (a recipe's every step, read again at each question, was most of it).
      this.history.push({ role: "user", content: question.slice(0, 300) }, { role: "assistant", content: said.length > 400 ? `${said.slice(0, 400)}…` : said });
      this.history = this.history.slice(-12);
      // A table, a chart, a recipe, facts, a list: drawn in Juno's own panel, over whatever is on
      // show, on both lenses (the panel grows for it; the Dashboard stays underneath).
      this.answer(answer, visual);
      for (const k of assistantLink.heard) k({ question, answer, link, visual });
      // Kept, with the time and tags: the phone shows it again, Juno finds it.
      void remember({ question, answer, visual, link, tags: tagsFor(question, [...tags, ...(toOpen ? [toOpen.toLowerCase()] : [])]) });
      if (config().ai.speak && said) platform().speak?.(said, l).catch(() => {});
      if (!toOpen && this.toOpenLater) toOpen = this.toOpenLater;
      this.toOpenLater = "";
      if (toOpen) {
        // The answer first, then the app it spoke of.
        const name = toOpen;
        setTimeout(() => this.target().forEach(g => g.open(name)), 700);
      }
    } catch (e) {
      if (mine !== this.asking) return;
      const msg = (e as Error).message;
      this.fail(msg);
      for (const k of assistantLink.heard) k({ question, answer: tr(msg), error: true });
    } finally {
      clearTimeout(tooLong);
      if (mine === this.asking) this.busy(false);
    }
  }

  /** The answer while it is being written: its first page, kept on (the whole of it comes after). */
  private writing(text: string): void {
    if (!text.trim()) return;
    // Shown under THINKING, as it is written: it is not the answer yet (the model may go on to do
    // something, and a half-answer sitting there as if it were finished read as a bug).
    this.draft = wrap(text, WIDTH, FONT).slice(-LINES);
    this.show();
  }

  private answer(text: string, visual?: Visual): void {
    this.from?.log?.(`Juno: said «${text.slice(0, 120)}»${visual ? ` (+${visual.kind})` : ""}`);
    this.draft = [];
    this.visual = visual ?? null;
    // Something drawn: the words go over it when they are short (a line or two), else on pages of
    // their own before it; then the drawing's pages. Nothing drawn: the words, as ever.
    this.caption = visual ? captionOf(text) : [];
    const words = visual && this.caption.length ? [] : (text ? wrap(text, WIDTH, FONT) : []);
    this.pages = [];
    for (let i = 0; i < words.length; i += LINES) this.pages.push(words.slice(i, i + LINES));
    this.drawnPages = visual ? panelPages(visual, this.pages.length ? [] : this.caption).pages : 0;
    if (!this.pages.length && !this.drawnPages) this.pages.push(["..."]);
    this.page = 0;
    this.state = "answer";
    this.show();
    this.hideLater();
  }

  /**
   * Something Juno says by itself, not asked (a timer rang, Whisper is ready): on the panel, over
   * whatever is on show, unless it is listening or thinking.
   */
  notice(text: string): void {
    if (this.state === "listening" || this.state === "sending" || this.state === "thinking") return;
    this.answer(text);
  }

  /** The same, as a warning (the yellow sign): something to do, such as an update. */
  warn(text: string): void {
    if (this.state === "listening" || this.state === "sending" || this.state === "thinking") return;
    this.fail(text, "warning");
  }

  // ── modes: translating, transcribing ─────────────────────────────────────
  /** Translating or writing down all it hears, until a tap; null: neither. */
  mode: "translate" | "transcribe" | null = null;
  private segmenter: Segmenter | null = null;
  private modeQueue: Int16Array[] = [];
  private modeBusy = false;
  /** Translating: the last thing said (its language, the words) and the same in the user's language. */
  private said: { from: string; text: string; to: string; into: string } | null = null;
  /** The language heard last that is not the user's: what the user says goes into it. */
  private theirs = "";
  /** Transcribing: what was written so far, and when it began. */
  private written: string[] = [];
  private modeSince = 0;

  private startMode(mode: "translate" | "transcribe", l: Lang): void {
    const g = this.target()[0];
    if (!g) return;
    // Translating is the Translator app's: it opens listening and runs on by itself, subtitle
    // after subtitle, until the user pauses it (a tap) or leaves it. Juno's panel gets out of its way.
    if (mode === "translate" && this.apps().some(a => a === "Translate")) {
      this.from?.log?.("Juno: the Translator, opened and listening");
      this.stopTimers();
      this.hide();
      this.target().forEach(x => x.open("Translate"));
      return;
    }
    this.stopTimers();
    this.mode = mode;
    this.said = null;
    this.written = [];
    this.modeSince = Date.now();
    this.modeQueue = [];
    this.segmenter = new Segmenter(speech => { this.modeQueue.push(speech); void this.modePump(); }, 600, 6000);
    this.mic = on => g.send(Uint8Array.of(L2.MIC, on ? 1 : 0));
    this.mic(true);
    this.state = mode === "translate" ? "translating" : "transcribing";
    this.pages = [wrap(MODE_SAID[mode][l], WIDTH, FONT)];
    this.page = 0;
    this.voice = 0;
    this.sentVoice = -1;
    this.show();
  }

  /** One piece of speech at a time (the phone recognizes one at a time); what came meanwhile together. */
  private async modePump(): Promise<void> {
    if (this.modeBusy) return;
    this.modeBusy = true;
    try {
      while (this.modeQueue.length && this.mode) {
        const speech = concat(this.modeQueue.splice(0));
        const me = config().ai.me || "it";
        if (this.mode === "translate") {
          const heard = await transcribe(speech, "auto");
          if (!heard.text || !this.mode) continue;
          const from = (heard.language || "").slice(0, 2) || "?";
          const other = this.theirs || (me === "en" ? "it" : "en");
          const t = await translate(heard.text, me, other, from);
          const src = (from !== "?" ? from : t.from).slice(0, 2);
          if (src && src !== me) this.theirs = src;
          const into = src === me ? other : me;
          this.said = { from: src, text: heard.text, to: into, into: t.text };
        } else {
          const heard = await transcribe(speech, me);
          if (!heard.text || !this.mode) continue;
          this.written.push(heard.text);
        }
        this.modeLines();
        this.show();
      }
    } catch (e) {
      this.from?.log?.(`Juno (${this.mode}): ${(e as Error).message}`);
    } finally {
      this.modeBusy = false;
    }
  }

  /** The panel in a mode: translating, what was said (dim, its language) and below it in the other; transcribing, the last lines written. */
  private modeLines(): void {
    if (this.mode === "translate" && this.said) {
      // The language's name in the user's (INGLESE, not ENGLISH).
      let name = languageName(this.said.from);
      try { name = new Intl.DisplayNames([config().ai.me || "it"], { type: "language" }).of(this.said.from) ?? name; } catch { /* old engine */ }
      const up = wrap(`${name.toUpperCase()}: ${this.said.text}`, WIDTH, FONT).slice(-2).map(x => `\u0001${x}`);
      const down = wrap(this.said.into, WIDTH, FONT).slice(-(LINES - up.length));
      this.pages = [[...up, ...down]];
    } else if (this.mode === "transcribe" && this.written.length) {
      this.pages = [wrap(this.written.join(" "), WIDTH, FONT).slice(-LINES)];
    }
    this.page = 0;
  }

  /** Out of the mode: the microphone off; transcribing, what was written saved in Notes. */
  private async stopMode(quiet = false): Promise<void> {
    const mode = this.mode;
    if (!mode) return;
    if (quiet) {
      // Held to talk: the glasses turned the microphone on for that; nothing turned off here.
      this.mode = null;
      this.segmenter = null;
      this.mic = null;
      this.modeQueue = [];
      return;
    }
    this.segmenter?.flush();
    this.mic?.(false);
    this.mic = null;
    // What was still being recognized: a moment for it (3 s at most).
    for (let i = 0; (this.modeBusy || this.modeQueue.length) && i < 60; i++) await new Promise(r => setTimeout(r, 50));
    this.mode = null;
    this.segmenter = null;
    const l = this.lang();
    let message = MODE_SAID.stopped[l];
    if (mode === "transcribe") {
      if (!this.written.length) message = MODE_SAID.nothing[l];
      else {
        const d = new Date(this.modeSince).toLocaleString(config().ai.me || "it", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
        const title = MODE_SAID.title[l].replace("{d}", d);
        try {
          const notes = await loadNotes();
          notes.unshift({ title, tags: ["trascrizione"], body: this.written.join(" ") });
          await saveNotes(notes);
          message = MODE_SAID.saved[l].replace("{t}", title);
        } catch (e) {
          message = (e as Error).message;
        }
      }
    }
    this.answer(message);
  }

  private waitTimer: ReturnType<typeof setInterval> | null = null;

  /** Whisper still loading: the wait counted down on the lenses, until it is ready (then it says so). */
  private countDown(): void {
    if (this.waitTimer) clearInterval(this.waitTimer);
    this.waitTimer = setInterval(() => {
      const deaf = missing("speech");
      if (this.state !== "info" || !deaf || whisperLeft() === null) {
        clearInterval(this.waitTimer!);
        this.waitTimer = null;
        return;
      }
      this.pages = paged(deaf);
      this.page = Math.min(this.page, this.pages.length - 1);
      this.show();
      this.hideLater(6000);
    }, 1000);
  }

  private fail(message: string, level: Level = "error", ms = 6000): void {
    this.stopListening();
    this.visual = null;
    this.drawnPages = 0;
    this.pages = paged(message);
    this.page = 0;
    this.state = level;
    this.show();
    this.hideLater(ms);
  }

  /** Away after a while: long enough to read the page; the next page comes by itself. */
  private hideLater(ms?: number): void {
    if (this.hideTimer) clearTimeout(this.hideTimer);

    const chars = this.page >= this.pages.length ? 120 : (this.pages[this.page] ?? []).join(" ").length;
    this.hideTimer = setTimeout(() => {
      if (SAID.has(this.state) && this.page + 1 < this.pageCount()) { this.page++; this.show(); this.hideLater(ms); }
      else this.hide();
    }, ms ?? Math.min(14_000, 2500 + chars * 45)); // (it was 5 s + 70 ms a letter, up to 25 s: in the way long after it was read)
  }

  private stopTimers(): void {
    if (this.hideTimer) clearTimeout(this.hideTimer);
    this.hideTimer = null;
    this.stopListening();
  }

  private lastPanel: Uint8Array | null = null;
  private keepAlive: ReturnType<typeof setInterval> | null = null;

  /** It told the user to wait for Whisper: it says when it is ready (only then, not at each start). */
  toldToWait = false;

  private panelGone = true;

  /** Its panel, gone from the lenses (the Juno app opened: it shows it all). */
  quiet(): void {
    this.panelGone = false;
    this.show();
  }

  hide(): void {
    this.stopTimers();
    this.state = "idle";
    this.pages = [];
    this.show();
    this.endAnnounce();
  }

  // ── the phone's notifications, as they come ─────────────────────────────
  /** The screen was lit for a notification: to go off again when the panel goes. */
  private peeking = false;
  /** A call ringing: the iPhone's id of it (to refuse it), and what keeps its panel on. */
  private call: { uid: number; timer: ReturnType<typeof setInterval> } | null = null;

  /**
   * A notification just in: who it is from and what it says, on the panel, the screen lit for it
   * and off again right after (the glasses see to that: only a screen that was off, and not if
   * the head went up meanwhile). Not while Juno listens or thinks, nor over a mode of its own.
   */
  announce(head: string, body: string): void {
    if (this.engaged()) return;
    const lines = [head.slice(0, 40), ...wrap(body, WIDTH, FONT)].slice(0, LINES * 2);
    this.put(lines);
    const ms = Math.min(9000, 3000 + lines.join(" ").length * 45);
    this.peek(Math.ceil((ms * this.pages.length) / 1000) + 2);
    this.hideLater(ms);
  }

  /** A call coming in: who, on the panel for as long as it rings; the left bar held refuses it. */
  ringing(uid: number, who: string): void {
    if (this.engaged()) return;
    this.endCall();
    const l = this.lang();
    this.put([CALL_HEAD[l], who.slice(0, 40), CALL_REFUSE[l]]);
    this.target().forEach(g => g.send(Uint8Array.of(L2.CALL, 1)));
    this.peek(8);
    let left = 15; // a minute at most
    const timer = setInterval(() => {
      if (--left <= 0 || this.state !== "info") return this.endCall(true);
      this.peek(8);
    }, 4000);
    this.call = { uid, timer };
  }

  /** That notification went from the iPhone: if it was the call ringing, it is over (answered, missed). */
  gone(uid: number): void {
    if (this.call?.uid === uid) this.endCall(true);
  }

  /** The left bar held while it rang: refused, on the iPhone. */
  refuse(): void {
    const c = this.call;
    if (!c) return;
    const m = new Uint8Array(6);
    m[0] = L2.NOTIFY_ACT;
    new DataView(m.buffer).setUint32(1, c.uid, true);
    this.target().forEach(g => g.send(m));
    this.from?.log?.("Juno: the call, refused");
    this.endCall(true);
  }

  private engaged(): boolean {
    return this.state === "listening" || this.state === "sending" || this.state === "thinking" || this.mode !== null;
  }

  private put(lines: string[]): void {
    this.stopTimers();
    this.visual = null;
    this.drawnPages = 0;
    this.caption = [];
    this.draft = [];
    this.pages = [];
    for (let i = 0; i < lines.length; i += LINES) this.pages.push(lines.slice(i, i + LINES));
    this.page = 0;
    this.state = "info";
    this.show();
  }

  private peek(seconds: number): void {
    this.peeking = true;
    this.target().forEach(g => g.send(Uint8Array.of(L2.PEEK, Math.min(255, seconds))));
  }

  private endCall(hide = false): void {
    const c = this.call;
    if (!c) return;
    this.call = null;
    clearInterval(c.timer);
    this.target().forEach(g => g.send(Uint8Array.of(L2.CALL, 0)));
    if (hide && this.state === "info") this.hide();
  }

  private endAnnounce(): void {
    if (this.call) this.endCall();
    if (!this.peeking) return;
    this.peeking = false;
    this.target().forEach(g => g.send(Uint8Array.of(L2.PEEK, 0)));
  }

  private target(): JunoGlasses[] {
    if (this.from?.connected) return [this.from];
    return [...this.glasses].filter(g => g.connected);
  }

  /** The panel on the lenses: its state, the voice, the page on show. */
  /** The pages of this answer: its words, then what it drew. */
  private pageCount(): number {
    return this.pages.length + this.drawnPages;
  }

  private show(): void {
    for (const f of this.changed) { try { f(); } catch (e) { console.error(e); } }
    const code = STATE_CODE[this.state];
    // A page of the drawing (a table, a chart, a recipe): the panel draws it, as tall as it needs,
    // over whatever is on show — both lenses, the Dashboard still under it.
    const drawing = code >= 3 && this.visual && this.page >= this.pages.length;
    if (drawing && this.visual) {
      const { ops, height } = drawPanel(this.visual, this.page - this.pages.length, this.pages.length ? [] : this.caption);
      const msg = new Uint8Array(6 + ops.length);
      msg.set([L2.JUNO_DRAW, code, Math.round(this.voice * 255), this.page, this.pageCount(), height]);
      msg.set(ops, 6);
      this.panelGone = false;
      for (const g of this.target()) g.send(msg);
      // Said again every 2 s as the header alone: the glasses keep what they drew (a table is not
      // sent over and over).
      this.lastPanel = msg.slice(0, 6);
      this.keepPanel();
      return;
    }
    // Listening: all it heard so far, the panel growing with it. Thinking: the answer as the model
    // writes it, once it has begun; until then, what it heard.
    const heard = code === 2 && this.draft.length ? this.draft
      : code >= 1 && code <= 2 && this.heardSoFar ? wrap(`«${this.heardSoFar}»`, WIDTH, FONT).slice(-LINES) : [];
    const lines = code >= 3 ? (this.pages[this.page] ?? []) : heard;
    // A line marked \u0001 is drawn dimmer (what was said, above its translation).
    const parts: number[] = [];
    lines.forEach((x, i) => {
      if (i) parts.push(10);
      if (x.startsWith("\u0001")) { parts.push(1); x = x.slice(1); }
      parts.push(...utf8(ascii(x), 78)); // UTF-8, at a whole letter (the glasses' line holds 79 bytes)
    });
    const text = Uint8Array.from(parts);
    const msg = new Uint8Array(5 + text.length);
    msg.set([L2.JUNO, code, Math.round(this.voice * 255), this.page, code >= 3 ? this.pageCount() : 0]);
    msg.set(text, 5);
    if (code === 0 && this.panelGone) return; // already gone: not again at every change
    this.panelGone = code === 0;
    for (const g of this.target()) g.send(msg);
    this.lastPanel = msg;
    this.keepPanel();
  }

  /** While the panel is up: said again every 2 s, so the glasses know the app is there (gone
   * quiet, the app closed or crashed: they take the panel away themselves, after 7 s). */
  private keepPanel(): void {
    if (this.panelGone || this.keepAlive) return;
    this.keepAlive = setInterval(() => {
      if (!this.lastPanel || this.lastPanel[1] === 0) { clearInterval(this.keepAlive!); this.keepAlive = null; return; }
      for (const g of this.target()) g.send(this.lastPanel);
    }, 2000);
  }
}

/** The one Juno: every pair of glasses and the phone talk to it. */
export const juno = new Juno();
