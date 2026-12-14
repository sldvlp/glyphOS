// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The glasses in the user's language: what the apps write on the lenses (ui.ts puts every text
 * through `tr`), the apps' names in the carousel, and the language the firmware is told (L2_LANG)
 * for its own screens. The apps are written in English; their words are looked up here, whole
 * (case aside), and failing that the labels in capitals word by word ("LOW 2  HIGH 9").
 */
import { config } from "./config.ts";

export type UiLang = "en" | "it" | "es" | "fr" | "de" | "pt";
const ORDER: UiLang[] = ["it", "es", "fr", "de", "pt"];

/** The language of the settings (the assistant's, the app's): the glasses follow it. */
export function uiLang(): UiLang {
  const c = (config().ai?.me ?? "it").slice(0, 2) as UiLang;
  return c === "en" || ORDER.includes(c) ? c : "en";
}

// English | it | es | fr | de | pt  (plain ASCII: the lenses' fonts have no accents)
const ROWS = `
Assistant|Assistente|Asistente|Assistant|Assistent|Assistente
Navigator|Navigatore|Navegador|Navigation|Navigation|Navegador
Translate|Traduttore|Traductor|Traduction|Ubersetzer|Tradutor
Captions|Sottotitoli|Subtitulos|Sous-titres|Untertitel|Legendas
Transcript|Trascrizione|Transcripcion|Transcription|Mitschrift|Transcricao
Notes|Note|Notas|Notes|Notizen|Notas
Notifications|Notifiche|Avisos|Notifications|Mitteilungen|Notificacoes
Timer|Timer|Temporizador|Minuteur|Timer|Temporizador
Weather|Meteo|Tiempo|Meteo|Wetter|Tempo
News|Notizie|Noticias|Actualites|Nachrichten|Noticias
Stocks|Borsa|Bolsa|Bourse|Borse|Bolsa
Music|Musica|Musica|Musique|Musik|Musica
Dashboard|Home|Inicio|Accueil|Start|Inicio
Hold the bar and ask|Tieni la barra e chiedi|Manten la barra y pregunta|Maintiens la barre et demande|Halte die Leiste und frag|Segura a barra e pergunta
it remembers this conversation|ricorda questa conversazione|recuerda esta conversacion|il se souvient de la conversation|es merkt sich das Gesprach|lembra-se desta conversa
search, notes, calendar, the way somewhere|ricerche, note, calendario, indicazioni|busquedas, notas, calendario, rutas|recherche, notes, agenda, itineraires|Suche, Notizen, Kalender, Wege|pesquisa, notas, calendario, caminhos
Listening|Ascolto|Escuchando|J'ecoute|Ich hore zu|A ouvir
Thinking|Penso|Pensando|Je reflechis|Ich denke nach|A pensar
Searching the web|Cerco sul web|Buscando en la web|Je cherche sur le web|Suche im Web|A pesquisar na web
Reading|Leggo|Leyendo|Je lis|Lese|A ler
Writing a note|Scrivo una nota|Escribiendo una nota|J'ecris une note|Schreibe eine Notiz|A escrever uma nota
Looking at your notes|Guardo le note|Mirando tus notas|Je regarde tes notes|Sehe deine Notizen an|A ver as notas
Looking in your notes|Cerco nelle note|Buscando en tus notas|Je cherche dans tes notes|Suche in deinen Notizen|A procurar nas notas
Reading your note|Leggo la nota|Leyendo tu nota|Je lis ta note|Lese deine Notiz|A ler a nota
Deleting a note|Elimino la nota|Borrando la nota|Je supprime la note|Losche die Notiz|A apagar a nota
Opening your note|Apro la nota|Abriendo tu nota|J'ouvre ta note|Offne deine Notiz|A abrir a nota
Adding to your calendar|Aggiungo al calendario|Anadiendo al calendario|J'ajoute a l'agenda|Trage in den Kalender ein|A adicionar ao calendario
Setting a reminder|Imposto un promemoria|Creando un recordatorio|Je cree un rappel|Erstelle eine Erinnerung|A criar um lembrete
Finding the way|Cerco la strada|Buscando la ruta|Je cherche l'itineraire|Suche den Weg|A procurar o caminho
Looking at the weather|Guardo il meteo|Mirando el tiempo|Je regarde la meteo|Schaue nach dem Wetter|A ver o tempo
Opening it|Lo apro|Abriendolo|J'ouvre|Offne es|A abrir
Too short: hold the bar while you speak|Troppo breve: tenga premuta la barra mentre parla|Muy corto: manten la barra mientras hablas|Trop court : maintiens la barre en parlant|Zu kurz: halte die Leiste, wahrend du sprichst|Muito curto: segura a barra enquanto falas
No sound from the glasses' microphone|Nessun suono dal microfono|Sin sonido del microfono|Aucun son du micro|Kein Ton vom Mikrofon|Sem som do microfone
Speech not recognized|Voce non riconosciuta|Voz no reconocida|Voix non reconnue|Sprache nicht erkannt|Voz nao reconhecida
I heard nothing: hold the bar and speak|Non ho sentito nulla: tenga premuta la barra e parli|No oi nada: manten la barra y habla|Je n'ai rien entendu : maintiens la barre et parle|Nichts gehort: halte die Leiste und sprich|Nao ouvi nada: segura a barra e fala
All clear|Niente di nuovo|Nada nuevo|Rien de nouveau|Nichts Neues|Nada de novo
the phone's notifications come here as they arrive|le notifiche del telefono arrivano qui|las notificaciones del telefono llegan aqui|les notifications du telephone arrivent ici|die Mitteilungen des Telefons kommen hierher|as notificacoes do telefone chegam aqui
No notes yet|Nessuna nota|Sin notas|Pas de notes|Keine Notizen|Sem notas
write them in the app, or ask the assistant|scrivile nell'app o chiedi all'assistente|escribelas en la app o pide al asistente|ecris-les dans l'app ou demande a l'assistant|schreib sie in der App oder frag den Assistenten|escreve-as na app ou pede ao assistente
(empty)|(vuota)|(vacia)|(vide)|(leer)|(vazia)
No feeds yet|Nessun feed|Sin fuentes|Aucun flux|Keine Feeds|Sem feeds
add them in the phone app: News|aggiungili nell'app: Notizie|anadelas en la app: Noticias|ajoute-les dans l'app : Actualites|fuge sie in der App hinzu: Nachrichten|adiciona-as na app: Noticias
Loading the headlines|Carico i titoli|Cargando titulares|Chargement des titres|Lade Schlagzeilen|A carregar as manchetes
No stocks yet|Nessun titolo|Sin valores|Aucun titre|Keine Aktien|Sem acoes
add them in the phone app: Stocks|aggiungili nell'app: Borsa|anadelos en la app: Bolsa|ajoute-les dans l'app : Bourse|fuge sie in der App hinzu: Borse|adiciona-as na app: Bolsa
Looking at the sky...|Guardo il cielo...|Mirando el cielo...|Je regarde le ciel...|Schaue zum Himmel...|A olhar o ceu...
NEXT 12 HOURS|PROSSIME 12 ORE|PROXIMAS 12 HORAS|12 PROCHAINES HEURES|NACHSTE 12 STUNDEN|PROXIMAS 12 HORAS
Preparing your route|Preparo il percorso|Preparando la ruta|Je prepare l'itineraire|Route wird berechnet|A preparar o percurso
Where to?|Dove andiamo?|A donde vamos?|On va ou ?|Wohin?|Para onde?
Navigation runs in the phone app|La navigazione va nell'app del telefono|La navegacion va en la app del telefono|La navigation passe par l'app du telephone|Die Navigation lauft in der App|A navegacao corre na app do telefone
it needs the phone's GPS|serve il GPS del telefono|necesita el GPS del telefono|il faut le GPS du telephone|sie braucht das GPS des Telefons|precisa do GPS do telefone
You are there|Sei arrivato|Has llegado|Tu es arrive|Du bist da|Chegaste
Arrived|Arrivato|Llegada|Arrive|Angekommen|Chegada
Straight on|Dritto|Recto|Tout droit|Geradeaus|Em frente
Roundabout|Rotonda|Rotonda|Rond-point|Kreisverkehr|Rotunda
U-turn|Inversione|Cambio de sentido|Demi-tour|Wenden|Inversao
their words, written here as they speak|le loro parole, scritte qui mentre parlano|sus palabras, escritas aqui mientras hablan|leurs mots, ecrits ici pendant qu'ils parlent|ihre Worte, hier mitgeschrieben|as palavras deles, escritas aqui enquanto falam
Listening to the people around you|Ascolto chi parla intorno a te|Escuchando a la gente a tu alrededor|J'ecoute les gens autour de toi|Hore den Leuten um dich zu|A ouvir quem esta a tua volta
Tap to listen|Tocca per ascoltare|Toca para escuchar|Touche pour ecouter|Tippen zum Zuhoren|Toca para ouvir
Speak: the words come here|Parla: le parole arrivano qui|Habla: las palabras llegan aqui|Parle : les mots arrivent ici|Sprich: die Worte kommen hierher|Fala: as palavras aparecem aqui
Tap to start|Tocca per iniziare|Toca para empezar|Touche pour commencer|Tippen zum Starten|Toca para comecar
Now playing|In riproduzione|Reproduciendo|En cours|Lauft gerade|A tocar
Clear|Sereno|Despejado|Degage|Klar|Limpo
Mostly clear|Poco nuvoloso|Poco nuboso|Peu nuageux|Uberwiegend klar|Pouco nublado
Partly cloudy|Parz. nuvoloso|Parc. nuboso|Partiel. nuageux|Teils bewolkt|Parc. nublado
Cloudy|Nuvoloso|Nuboso|Nuageux|Bewolkt|Nublado
Overcast|Coperto|Cubierto|Couvert|Bedeckt|Encoberto
Sunny|Soleggiato|Soleado|Ensoleille|Sonnig|Ensolarado
Some sun|Schiarite|Algo de sol|Eclaircies|Heiter|Abertas
Fog|Nebbia|Niebla|Brouillard|Nebel|Nevoeiro
Drizzle|Pioviggine|Llovizna|Bruine|Niesel|Chuvisco
Freezing drizzle|Pioviggine gelata|Llovizna helada|Bruine verglacante|Gefrierender Niesel|Chuvisco gelado
Rain|Pioggia|Lluvia|Pluie|Regen|Chuva
Light rain|Pioggia debole|Lluvia debil|Pluie faible|Leichter Regen|Chuva fraca
Heavy rain|Pioggia forte|Lluvia fuerte|Forte pluie|Starker Regen|Chuva forte
Freezing rain|Pioggia gelata|Lluvia helada|Pluie verglacante|Eisregen|Chuva gelada
Snow|Neve|Nieve|Neige|Schnee|Neve
Light snow|Neve debole|Nieve debil|Neige faible|Leichter Schnee|Neve fraca
Heavy snow|Neve forte|Nieve fuerte|Forte neige|Starker Schnee|Neve forte
Snow grains|Nevischio|Cinarra|Neige en grains|Griesel|Neve granulada
Showers|Rovesci|Chubascos|Averses|Schauer|Aguaceiros
Violent showers|Rovesci forti|Chubascos fuertes|Fortes averses|Starke Schauer|Aguaceiros fortes
Snow showers|Rovesci di neve|Chubascos de nieve|Averses de neige|Schneeschauer|Aguaceiros de neve
Storm|Temporale|Tormenta|Orage|Gewitter|Trovoada
Thunderstorm|Temporale|Tormenta|Orage|Gewitter|Trovoada
Thunderstorm, hail|Temporale e grandine|Tormenta y granizo|Orage et grele|Gewitter, Hagel|Trovoada e granizo
5 DAYS|5 GIORNI|5 DIAS|5 JOURS|5 TAGE|5 DIAS
NO DATA|NESSUN DATO|SIN DATOS|PAS DE DONNEES|KEINE DATEN|SEM DADOS
TIME'S UP|TEMPO SCADUTO|SE ACABO EL TIEMPO|TEMPS ECOULE|ZEIT ABGELAUFEN|TEMPO ESGOTADO
tap|tocca|toca|touche|tippen|toca
double|doppio|doble|double|doppelt|duplo
hold|tieni|manten|maintiens|halten|segura
release|rilascia|suelta|relache|loslassen|larga
next|avanti|siguiente|suivant|weiter|seguinte
open|apri|abrir|ouvrir|offnen|abrir
more|altro|mas|plus|mehr|mais
carousel|menu|menu|menu|Menu|menu
talk|parla|habla|parle|sprechen|fala
send|invia|enviar|envoyer|senden|enviar
ask again|richiedi|preguntar|redemander|nochmal fragen|perguntar
try again|riprova|reintentar|reessayer|nochmal|tentar
again|ancora|otra vez|encore|nochmal|outra vez
now|adesso|ahora|maintenant|jetzt|agora
reset|azzera|reiniciar|remettre|zurucksetzen|repor
stop|ferma|parar|arreter|stopp|parar
start|avvia|iniciar|demarrer|start|iniciar
pause|pausa|pausa|pause|Pause|pausa
listen|ascolta|escuchar|ecouter|zuhoren|ouvir
speak|parla|hablar|parler|sprechen|falar
previous|indietro|anterior|precedent|zuruck|anterior
Translating|Traduco|Traduciendo|Traduction|Ubersetze|A traduzir
Loading the article|Carico l'articolo|Cargando el articulo|Chargement de l'article|Lade den Artikel|A carregar o artigo
close|chiudi|cerrar|fermer|schliessen|fechar
Steps|Passaggi|Pasos|Etapes|Schritte|Passos
Today|Oggi|Hoy|Aujourd'hui|Heute|Hoje
Tomorrow|Domani|Manana|Demain|Morgen|Amanha
Sky|Cielo|Cielo|Ciel|Himmel|Ceu
Day|Giorno|Dia|Jour|Tag|Dia
Ingredients|Ingredienti|Ingredientes|Ingredients|Zutaten|Ingredientes
back|indietro|atras|retour|zuruck|voltar
home|home|inicio|accueil|Start|inicio
leave|esci|salir|quitter|beenden|sair
day range|min-max oggi|rango del dia|plage du jour|Tagesspanne|intervalo do dia
52 weeks|52 settimane|52 semanas|52 semaines|52 Wochen|52 semanas
volume|volume|volumen|volume|Volumen|volume
chart|grafico|grafico|graphique|Diagramm|grafico
company|azienda|empresa|entreprise|Firma|empresa
Tap and speak|Tocchi e parli|Toca y habla|Touche et parle|Tippen und sprechen|Toca e fala
or hold the right bar, anywhere|o tenga premuta la barra destra, ovunque|o manten la barra derecha, donde sea|ou maintiens la barre droite, n'importe ou|oder halte die rechte Leiste, uberall|ou segura a barra direita, em qualquer lado
list|lista|lista|liste|Liste|lista
add them in the phone app, or ask Juno|aggiungili nell'app o chiedi a Juno|anadelos en la app o pideselo a Juno|ajoute-les dans l'app ou demande a Juno|fuge sie in der App hinzu oder frag Juno|adiciona-as na app ou pede ao Juno
the feed is empty|il feed e vuoto|la fuente esta vacia|le flux est vide|der Feed ist leer|o feed esta vazio
next feed|feed dopo|otra fuente|flux suivant|nachster Feed|feed seguinte
car / bike / walk|auto / bici / piedi|coche / bici / pie|voiture / velo / pied|Auto / Rad / Fuss|carro / bike / pe
Left|A sinistra|A la izquierda|A gauche|Links|A esquerda
Right|A destra|A la derecha|A droite|Rechts|A direita
Slight left|Leggermente a sinistra|Ligeramente a la izquierda|Legerement a gauche|Leicht links|Ligeiramente a esquerda
Slight right|Leggermente a destra|Ligeramente a la derecha|Legerement a droite|Leicht rechts|Ligeiramente a direita
Sharp left|Tutto a sinistra|Cerrado a la izquierda|Serrez a gauche|Scharf links|Apertado a esquerda
Sharp right|Tutto a destra|Cerrado a la derecha|Serrez a droite|Scharf rechts|Apertado a direita
Keep left|Tieni la sinistra|Mantente a la izquierda|Restez a gauche|Links halten|Mantem a esquerda
Keep right|Tieni la destra|Mantente a la derecha|Restez a droite|Rechts halten|Mantem a direita
Merge|Immettiti|Incorporate|Insere-toi|Einfadeln|Entra na via
exit|uscita|salida|sortie|Ausfahrt|saida
THEN|POI|LUEGO|PUIS|DANN|DEPOIS
choose on the phone, or ask the assistant|scegli sul telefono o chiedi all'assistente|elige en el telefono o pide al asistente|choisis sur le telephone ou demande a l'assistant|wahle am Telefon oder frag den Assistenten|escolhe no telefone ou pede ao assistente
(no text)|(nessun testo)|(sin texto)|(sans texte)|(kein Text)|(sem texto)
This device has no model of its own: pick another in the settings|Questo telefono non ha un modello suo: scegline un altro nelle impostazioni|Este telefono no tiene modelo propio: elige otro en los ajustes|Ce telephone n'a pas de modele : choisis-en un autre dans les reglages|Dieses Telefon hat kein eigenes Modell: wahle ein anderes in den Einstellungen|Este telefone nao tem modelo proprio: escolhe outro nas definicoes
Set the address of your server in the settings|Imposta l'indirizzo del tuo server nelle impostazioni|Pon la direccion de tu servidor en los ajustes|Indique l'adresse de ton serveur dans les reglages|Gib die Adresse deines Servers in den Einstellungen an|Indica o endereco do teu servidor nas definicoes
Add your OpenAI key in the settings|Aggiungi la tua chiave OpenAI nelle impostazioni|Anade tu clave de OpenAI en los ajustes|Ajoute ta cle OpenAI dans les reglages|Trag deinen OpenAI-Schlussel in den Einstellungen ein|Adiciona a tua chave OpenAI nas definicoes
Add your Anthropic key in the settings|Aggiungi la tua chiave Anthropic nelle impostazioni|Anade tu clave de Anthropic en los ajustes|Ajoute ta cle Anthropic dans les reglages|Trag deinen Anthropic-Schlussel in den Einstellungen ein|Adiciona a tua chave Anthropic nas definicoes
Add your DeepSeek key in the settings|Aggiungi la tua chiave DeepSeek nelle impostazioni|Anade tu clave de DeepSeek en los ajustes|Ajoute ta cle DeepSeek dans les reglages|Trag deinen DeepSeek-Schlussel in den Einstellungen ein|Adiciona a tua chave DeepSeek nas definicoes
I could not finish that.|Non sono riuscito a finire.|No he podido terminar.|Je n'ai pas pu finir.|Das konnte ich nicht abschliessen.|Nao consegui terminar.
Agenda|Agenda|Agenda|Agenda|Agenda|Agenda
Lists|Liste|Listas|Listes|Listen|Listas
Stopwatch|Cronometro|Cronometro|Chronometre|Stoppuhr|Cronometro
Focus|Focus|Enfoque|Focus|Fokus|Foco
Break|Pausa|Pausa|Pause|Pause|Pausa
Long break|Pausa lunga|Pausa larga|Longue pause|Lange Pause|Pausa longa
Prompter|Suggeritore|Apuntador|Prompteur|Prompter|Ponto
Nothing planned|Niente in programma|Nada previsto|Rien de prevu|Nichts geplant|Nada previsto
No calendar access|Calendario non accessibile|Sin acceso al calendario|Pas d'acces au calendrier|Kein Kalenderzugriff|Sem acesso ao calendario
allow it in the phone app: the Dashboard, Next event|lo permetta nell'app: Home, Prossimo evento|permitelo en la app: Inicio, Proximo evento|autorise-le dans l'app : Accueil, Prochain evenement|in der App erlauben: Start, Nachster Termin|permite-o na app: Inicio, Proximo evento
next day|giorno dopo|dia siguiente|jour suivant|nachster Tag|dia seguinte
today|oggi|hoy|aujourd'hui|heute|hoje
start|avvia|iniciar|demarrer|Start|iniciar
stop|ferma|parar|arreter|Stopp|parar
lap|giro|vuelta|tour|Runde|volta
reset|azzera|reiniciar|remettre a zero|zurucksetzen|repor
pause|pausa|pausa|pause|Pause|pausa
skip|salta|saltar|passer|uberspringen|saltar
go on|riprendi|seguir|reprendre|weiter|continuar
next note|nota dopo|nota siguiente|note suivante|nachste Notiz|nota seguinte
slow|lento|lento|lent|langsam|lento
normal|normale|normal|normal|normal|normal
fast|veloce|rapido|rapide|schnell|rapido
next|avanti|siguiente|suivant|weiter|seguinte
done|fatto|hecho|fait|erledigt|feito
not done|da fare|pendiente|a faire|offen|por fazer
No lists yet|Ancora nessuna lista|Aun no hay listas|Pas encore de listes|Noch keine Listen|Ainda nao ha listas
a note with lines that start with - is a list|una nota con righe che iniziano con - e una lista|una nota con lineas que empiezan por - es una lista|une note dont les lignes commencent par - est une liste|eine Notiz mit Zeilen, die mit - beginnen, ist eine Liste|uma nota com linhas que comecam por - e uma lista
write what you will say as a note, in the phone app|scriva cosa dira come nota, nell'app|escribe lo que diras como nota, en la app|ecris ce que tu diras dans une note, dans l'app|schreib, was du sagen willst, als Notiz in der App|escreve o que vais dizer como nota, na app
Focus done: take a break|Focus finito: faccia una pausa|Enfoque terminado: haz una pausa|Focus termine : fais une pause|Fokus vorbei: mach eine Pause|Foco terminado: faz uma pausa
Break over: back to it|Pausa finita: si riparte|Pausa terminada: a seguir|Pause terminee : on reprend|Pause vorbei: weiter geht's|Pausa terminada: de volta
Teleprompter|Teleprompter|Teleprompter|Teleprompteur|Teleprompter|Teleponto
next line|riga dopo|linea siguiente|ligne suivante|nachste Zeile|linha seguinte
start again|da capo|desde el principio|recommencer|von vorn|recomecar
listen|ascolta|escuchar|ecouter|zuhoren|ouvir
tomorrow|domani|manana|demain|morgen|amanha
all day|tutto il giorno|todo el dia|toute la journee|ganztags|todo o dia
`;

// Labels in capitals, word by word, inside longer texts ("LOW 2  HIGH 9", "+3.7% TODAY").
const WORDS = `
LOW|MIN|MIN|MIN|MIN|MIN
HIGH|MAX|MAX|MAX|MAX|MAX
RAIN|PIOGGIA|LLUVIA|PLUIE|REGEN|CHUVA
FEELS|PERCEPITI|SENSACION|RESSENTI|GEFUHLT|SENSACAO
WIND|VENTO|VIENTO|VENT|WIND|VENTO
TODAY|OGGI|HOY|AUJOURD'HUI|HEUTE|HOJE
DAY|GIORNO|DIA|JOUR|TAG|DIA
VOL|VOL|VOL|VOL|VOL|VOL
ROUND|GIRO|RONDA|TOUR|RUNDE|RONDA
BREAK|PAUSA|PAUSA|PAUSE|PAUSE|PAUSA
LONG|LUNGA|LARGA|LONGUE|LANGE|LONGA
RUNNING|IN CORSO|EN MARCHA|EN COURS|LAUFT|A CONTAR
STOPPED|FERMO|PARADO|ARRETE|GESTOPPT|PARADO
LAP|GIRO|VUELTA|TOUR|RUNDE|VOLTA
WORDS|PAROLE|PALABRAS|MOTS|WORTER|PALAVRAS
PAGES|PAGINE|PAGINAS|PAGES|SEITEN|PAGINAS
SLOW|LENTO|LENTO|LENT|LANGSAM|LENTO
NORMAL|NORMALE|NORMAL|NORMAL|NORMAL|NORMAL
FAST|VELOCE|RAPIDO|RAPIDE|SCHNELL|RAPIDO
END|FINE|FIN|FIN|ENDE|FIM
TOMORROW|DOMANI|MANANA|DEMAIN|MORGEN|AMANHA
NOW|ORA|AHORA|MAINTENANT|JETZT|AGORA
MON|LUN|LUN|LUN|MO|SEG
TUE|MAR|MAR|MAR|DI|TER
WED|MER|MIE|MER|MI|QUA
THU|GIO|JUE|JEU|DO|QUI
FRI|VEN|VIE|VEN|FR|SEX
SAT|SAB|SAB|SAM|SA|SAB
SUN|DOM|DOM|DIM|SO|DOM
LEFT|RESTANO|QUEDAN|RESTE|NOCH|FALTAM
ARRIVE|ARRIVO|LLEGADA|ARRIVEE|ANKUNFT|CHEGADA
ARRIVED|ARRIVATO|LLEGADO|ARRIVE|ANGEKOMMEN|CHEGOU
CAR|AUTO|COCHE|VOITURE|AUTO|CARRO
BIKE|BICI|BICI|VELO|RAD|BIKE
WALK|PIEDI|A PIE|A PIED|ZU FUSS|A PE
PAUSED|IN PAUSA|EN PAUSA|EN PAUSE|PAUSIERT|EM PAUSA
Getting ready...|Mi preparo...|Preparando...|Preparation...|Wird bereit...|A preparar...
GETTING READY|MI PREPARO|PREPARANDO|PREPARATION|WIRD BEREIT|A PREPARAR
LISTENING|ASCOLTO|ESCUCHANDO|ECOUTE|HORE ZU|A OUVIR
TRANSLATING...|TRADUCO...|TRADUCIENDO...|TRADUCTION...|UBERSETZE...|A TRADUZIR...
`;

type Table = Map<string, string[]>;
const parse = (rows: string): Table => new Map(rows.trim().split("\n").map(r => {
  const [en, ...rest] = r.split("|");
  return [en.toLowerCase(), rest];
}));
const PHRASES = parse(ROWS);
const LABELS = parse(WORDS);
const LABEL_RE = new RegExp(`(?<![A-Z'])(${[...LABELS.keys()].map(k => k.toUpperCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).sort((a, b) => b.length - a.length).join("|")})(?![A-Z'])`, "g");

/** `text` in the glasses' language: as it is when nothing matches (a name, a headline, an answer). */
export function tr(text: string, l: UiLang = uiLang()): string {
  if (l === "en" || !text) return text;
  const k = ORDER.indexOf(l);
  const hit = PHRASES.get(text.toLowerCase());
  if (hit) {
    const out = hit[k] ?? text;
    if (text === text.toUpperCase() && /[A-Z]/.test(text)) return out.toUpperCase();
    if (text[0] === text[0].toLowerCase()) return out[0].toLowerCase() + out.slice(1);
    return out;
  }
  // Capitals only (a label with numbers): word by word.
  if (/[A-Z]{2}/.test(text) && text === text.toUpperCase()) {
    return text.replace(LABEL_RE, w => LABELS.get(w.toLowerCase())?.[k] ?? w);
  }
  return text;
}

/** The firmware's code for a language (L2_LANG): 0 English, 1 Italian, 2 Spanish, 3 French, 4 German, 5 Portuguese. */
export const langCode = (l: UiLang = uiLang()): number => (l === "en" ? 0 : ORDER.indexOf(l) + 1);
