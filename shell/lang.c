/* SPDX-License-Identifier: GPL-3.0-or-later */
/* glyphOS's own words in six languages (lang.h). Plain ASCII: the lenses' fonts have no accents. */
#include "lang.h"

#include <string.h>

uint8_t shell_lang;

static const char *const words[][LANG_COUNT] = {
	{"DASHBOARD", "HOME", "INICIO", "ACCUEIL", "START", "INICIO"},
	{"STATUS", "STATO", "ESTADO", "ETAT", "STATUS", "ESTADO"},
	{"OS", "OS", "OS", "OS", "OS", "OS"},
	{"APP", "APP", "APP", "APP", "APP", "APP"},
	{"UPTIME", "ACCESO DA", "ENCENDIDO", "ALLUME DEPUIS", "LAUFZEIT", "LIGADO HA"},
	{"LINK", "COLLEGAMENTO", "CONEXION", "LIAISON", "VERBINDUNG", "LIGACAO"},
	{"FRAME", "FRAME", "FRAME", "IMAGE", "BILD", "FRAME"},
	{"FREE", "LIBERA", "LIBRE", "LIBRE", "FREI", "LIVRE"},
	{"MESSAGES", "MESSAGGI", "MENSAJES", "MESSAGES", "NACHRICHTEN", "MENSAGENS"},
	{"BATTERY", "BATTERIA", "BATERIA", "BATTERIE", "AKKU", "BATERIA"},
	{"LAST", "ULTIMI", "ULTIMOS", "DERNIERS", "ZULETZT", "ULTIMOS"},
	{"On", "Attivo", "Activo", "Actif", "An", "Ligado"},
	{"Off", "Spento", "Apagado", "Eteint", "Aus", "Desligado"},
	{"STOCKS AND NEWS: SET THEM IN THE GLYPHOS APP", "BORSA E NOTIZIE: SCEGLILE NELL'APP GLYPHOS", "BOLSA Y NOTICIAS: ELIGELAS EN LA APP GLYPHOS", "BOURSE ET INFOS : CHOISIS-LES DANS L'APP GLYPHOS", "BORSE UND NEWS: WAHLE SIE IN DER GLYPHOS-APP", "BOLSA E NOTICIAS: ESCOLHE-AS NA APP GLYPHOS"},
	{"CONNECT A PHONE OR COMPUTER FOR CALENDAR, NEWS AND STOCKS", "COLLEGA IL TELEFONO PER CALENDARIO, NOTIZIE E BORSA", "CONECTA EL TELEFONO PARA CALENDARIO, NOTICIAS Y BOLSA", "CONNECTE LE TELEPHONE POUR L'AGENDA, LES INFOS ET LA BOURSE", "VERBINDE DAS TELEFON FUR KALENDER, NEWS UND BORSE", "LIGA O TELEFONE PARA CALENDARIO, NOTICIAS E BOLSA"},
	{"MON", "LUN", "LUN", "LUN", "MO", "SEG"},
	{"TUE", "MAR", "MAR", "MAR", "DI", "TER"},
	{"WED", "MER", "MIE", "MER", "MI", "QUA"},
	{"THU", "GIO", "JUE", "JEU", "DO", "QUI"},
	{"FRI", "VEN", "VIE", "VEN", "FR", "SEX"},
	{"SAT", "SAB", "SAB", "SAM", "SA", "SAB"},
	{"SUN", "DOM", "DOM", "DIM", "SO", "DOM"},
	{"JAN", "GEN", "ENE", "JAN", "JAN", "JAN"},
	{"FEB", "FEB", "FEB", "FEV", "FEB", "FEV"},
	{"MAR", "MAR", "MAR", "MARS", "MARZ", "MAR"},
	{"APR", "APR", "ABR", "AVR", "APR", "ABR"},
	{"MAY", "MAG", "MAY", "MAI", "MAI", "MAI"},
	{"JUN", "GIU", "JUN", "JUIN", "JUNI", "JUN"},
	{"JUL", "LUG", "JUL", "JUIL", "JULI", "JUL"},
	{"AUG", "AGO", "AGO", "AOUT", "AUG", "AGO"},
	{"SEP", "SET", "SEP", "SEPT", "SEP", "SET"},
	{"OCT", "OTT", "OCT", "OCT", "OKT", "OUT"},
	{"NOV", "NOV", "NOV", "NOV", "NOV", "NOV"},
	{"DEC", "DIC", "DIC", "DEC", "DEZ", "DEZ"},
	{"Thunder", "Temporale", "Tormenta", "Orage", "Gewitter", "Trovoada"},
	{"Snow", "Neve", "Nieve", "Neige", "Schnee", "Neve"},
	{"Rain", "Pioggia", "Lluvia", "Pluie", "Regen", "Chuva"},
	{"Shower", "Rovesci", "Chubascos", "Averses", "Schauer", "Aguaceiros"},
	{"Drizzle", "Pioviggine", "Llovizna", "Bruine", "Niesel", "Chuvisco"},
	{"Fog", "Nebbia", "Niebla", "Brouillard", "Nebel", "Nevoeiro"},
	{"Overcast", "Coperto", "Cubierto", "Couvert", "Bedeckt", "Encoberto"},
	{"Partly", "Variabile", "Variable", "Variable", "Wechselhaft", "Variavel"},
	{"Clear", "Sereno", "Despejado", "Degage", "Klar", "Limpo"},
	{"Mostly clear", "Poco nuvoloso", "Poco nuboso", "Peu nuageux", "Meist klar", "Pouco nublado"},
	{"Partly cloudy", "Variabile", "Variable", "Variable", "Wechselhaft", "Variavel"},
	{"Showers", "Rovesci", "Chubascos", "Averses", "Schauer", "Aguaceiros"},
	{"Snow showers", "Rovesci di neve", "Chubascos de nieve", "Averses de neige", "Schneeschauer", "Aguaceiros de neve"},
	{"Thunderstorm", "Temporale", "Tormenta", "Orage", "Gewitter", "Trovoada"},
	{"NEXT", "PROSSIMO", "PROXIMO", "A VENIR", "NACHSTER", "PROXIMO"},
	{"Nothing coming up", "Niente in arrivo", "Nada pendiente", "Rien de prevu", "Nichts geplant", "Nada agendado"},
	{"NOTIFICATIONS", "NOTIFICHE", "AVISOS", "NOTIFICATIONS", "MITTEILUNGEN", "NOTIFICACOES"},
	{"All clear", "Niente di nuovo", "Nada nuevo", "Rien de nouveau", "Nichts Neues", "Nada de novo"},
	{"LOW %s  HIGH %s", "MIN %s  MAX %s", "MIN %s  MAX %s", "MIN %s  MAX %s", "MIN %s  MAX %s", "MIN %s  MAX %s"},
	{"WEATHER", "METEO", "TIEMPO", "METEO", "WETTER", "TEMPO"},
	{"Not yet", "Non ancora", "Aun no", "Pas encore", "Noch nicht", "Ainda nao"},
	{"STOCKS", "BORSA", "BOLSA", "BOURSE", "BORSE", "BOLSA"},
	{"None yet", "Nessuno", "Ninguno", "Aucun", "Keine", "Nenhum"},
	{"CHART", "GRAFICO", "GRAFICO", "GRAPHIQUE", "DIAGRAMM", "GRAFICO"},
	{"NEWS", "NOTIZIE", "NOTICIAS", "INFOS", "NEWS", "NOTICIAS"},
	{"Home", "Home", "Inicio", "Accueil", "Start", "Inicio"},
	{"Brightness", "Luminosita", "Brillo", "Luminosite", "Helligkeit", "Brilho"},
	{"Head-up", "Testa su", "Cabeza arriba", "Tete levee", "Kopf hoch", "Cabeca erguida"},
	{"APPS", "APP", "APPS", "APPS", "APPS", "APPS"},
	{"TAP", "TOCCA", "TOCA", "TOUCHE", "TIPPEN", "TOCA"},
	{"DOUBLE", "DOPPIO", "DOBLE", "DOUBLE", "DOPPELT", "DUPLO"},
	{"BACK", "INDIETRO", "ATRAS", "RETOUR", "ZURUCK", "VOLTAR"},
	{"HOLD", "TIENI", "MANTEN", "MAINTIENS", "HALTEN", "SEGURA"},
	{"OPEN", "APRI", "ABRIR", "OUVRIR", "OFFNEN", "ABRIR"},
	{"OPENING", "APRO", "ABRIENDO", "OUVERTURE", "OFFNE", "A ABRIR"},
	{"NO PHONE OR COMPUTER CONNECTED", "NESSUN TELEFONO COLLEGATO", "NINGUN TELEFONO CONECTADO", "AUCUN TELEPHONE CONNECTE", "KEIN TELEFON VERBUNDEN", "NENHUM TELEFONE LIGADO"},
	{"HEAD-UP", "TESTA SU", "CABEZA ARRIBA", "TETE LEVEE", "KOPF HOCH", "CABECA ERGUIDA"},
	{"Look straight ahead", "Guarda dritto davanti", "Mira al frente", "Regarde droit devant", "Schau geradeaus", "Olha em frente"},
	{"Now look up", "Ora guarda in alto", "Ahora mira arriba", "Maintenant regarde en haut", "Jetzt nach oben schauen", "Agora olha para cima"},
	{"Saved", "Salvato", "Guardado", "Enregistre", "Gespeichert", "Guardado"},
	{"No motion sensor", "Nessun sensore di movimento", "Sin sensor de movimiento", "Pas de capteur de mouvement", "Kein Bewegungssensor", "Sem sensor de movimento"},
	{"as you do when walking", "come quando cammini", "como cuando caminas", "comme en marchant", "wie beim Gehen", "como quando andas"},
	{"where the dashboard should open", "dove deve aprirsi la home", "donde debe abrirse el inicio", "la ou l'accueil doit s'ouvrir", "wo der Start aufgehen soll", "onde o inicio deve abrir"},
	{"the dashboard opens from this angle", "la home si apre da questo angolo", "el inicio se abre desde este angulo", "l'accueil s'ouvre a cet angle", "der Start offnet ab diesem Winkel", "o inicio abre a partir deste angulo"},
	{"nothing was changed", "nessuna modifica", "no se ha cambiado nada", "rien n'a change", "nichts geandert", "nada foi alterado"},
	{"NOW %d DEGREES UP", "ORA %d GRADI IN SU", "AHORA %d GRADOS ARRIBA", "%d DEGRES VERS LE HAUT", "JETZT %d GRAD NACH OBEN", "AGORA %d GRAUS PARA CIMA"},
	{"OK", "OK", "OK", "OK", "OK", "OK"},
	{"CANCEL", "ANNULLA", "CANCELAR", "ANNULER", "ABBRECHEN", "CANCELAR"},
	{"BRIGHTNESS", "LUMINOSITA", "BRILLO", "LUMINOSITE", "HELLIGKEIT", "BRILHO"},
	{"AUTO", "AUTO", "AUTO", "AUTO", "AUTO", "AUTO"},
	{"MANUAL", "MANUALE", "MANUAL", "MANUEL", "MANUELL", "MANUAL"},
	{"Automatic", "Automatica", "Automatico", "Automatique", "Automatisch", "Automatico"},
	{"Level", "Livello", "Nivel", "Niveau", "Stufe", "Nivel"},
	{"BRIGHTER", "PIU LUCE", "MAS BRILLO", "PLUS CLAIR", "HELLER", "MAIS BRILHO"},
	{"DIMMER", "MENO LUCE", "MENOS BRILLO", "PLUS SOMBRE", "DUNKLER", "MENOS BRILHO"},
	{"DONE", "FATTO", "LISTO", "FINI", "FERTIG", "FEITO"},
	{"Weather", "Meteo", "Tiempo", "Meteo", "Wetter", "Tempo"},
	{"News", "Notizie", "Noticias", "Actualites", "Nachrichten", "Noticias"},
	{"Stocks", "Borsa", "Bolsa", "Bourse", "Borse", "Bolsa"},
	{"Notifications", "Notifiche", "Avisos", "Notifications", "Mitteilungen", "Notificacoes"},
	{"Navigator", "Navigatore", "Navegador", "Navigation", "Navigation", "Navegador"},
	{"Notes", "Note", "Notas", "Notes", "Notizen", "Notas"},
	/* What each app is, a line under its name in the apps' list (short: the column is 236 px). */
	{"The sky where you are", "Il cielo dove si trova", "El cielo donde estas", "Le ciel ou vous etes", "Der Himmel bei Ihnen", "O ceu onde esta"},
	{"Your feeds' headlines", "I titoli delle sue fonti", "Titulares de tus fuentes", "Les titres de vos sources", "Ihre Schlagzeilen", "Os titulos das suas fontes"},
	{"The stocks you follow", "I titoli che segue", "Los valores que sigues", "Les titres suivis", "Die Aktien, die Sie folgen", "Os titulos que segue"},
	{"Your notes, to read", "Le sue note, da leggere", "Tus notas, para leer", "Vos notes, a lire", "Ihre Notizen zum Lesen", "As suas notas, para ler"},
	{"What the phone showed", "Gli avvisi del telefono", "Los avisos del telefono", "Les avis du telephone", "Hinweise vom Telefon", "Os avisos do telefone"},
	{"The way to anywhere", "La strada per ovunque", "El camino a donde sea", "Le chemin vers partout", "Der Weg uberallhin", "O caminho para onde quiser"},
	{"Ask it anything", "Gli chieda qualsiasi cosa", "Preguntale lo que sea", "Demandez-lui tout", "Fragen Sie ihn alles", "Pergunte-lhe tudo"},
	{"What is playing", "Cosa sta suonando", "Lo que suena", "Ce qui joue", "Was gerade lauft", "O que esta a tocar"},
	{"A countdown up top", "Il conto alla rovescia", "La cuenta atras arriba", "Le compte a rebours", "Der Countdown oben", "A contagem acima"},
	{"Others' words, translated", "Le parole altrui, tradotte", "Lo que dicen, traducido", "Les mots des autres", "Fremde Worte, ubersetzt", "O que dizem, traduzido"},
	{"Their words, written down", "Le loro parole, scritte", "Sus palabras, escritas", "Leurs mots, ecrits", "Ihre Worte, notiert", "As palavras deles, escritas"},
	{"Timer", "Timer", "Temporizador", "Minuteur", "Timer", "Temporizador"},
	{"Translate", "Traduttore", "Traductor", "Traduction", "Ubersetzer", "Tradutor"},
	{"Teleprompter", "Teleprompter", "Teleprompter", "Teleprompteur", "Teleprompter", "Teleponto"},
	{"Your speech, as you read it", "Il suo discorso, mentre lo legge", "Su discurso, mientras lo lee", "Votre discours, a la lecture", "Ihre Rede, beim Lesen", "O seu discurso, ao ler"},
	{"Captions", "Sottotitoli", "Subtitulos", "Sous-titres", "Untertitel", "Legendas"},
	{"Music", "Musica", "Musica", "Musique", "Musik", "Musica"},
	{"Where to?", "Dove andiamo?", "A donde vamos?", "On va ou ?", "Wohin?", "Para onde?"},
	{"Hold the right bar to ask", "Tieni la barra destra e chiedi", "Manten la barra derecha y pregunta", "Maintiens la barre droite et demande", "Rechte Leiste halten und fragen", "Segura a barra direita e pergunta"},
	{"Assistant", "Assistente", "Asistente", "Assistant", "Assistent", "Assistente"},
	{"UPDATING GLYPHOS", "AGGIORNAMENTO", "ACTUALIZANDO", "MISE A JOUR", "UPDATE LAUFT", "A ATUALIZAR"},
	{"Turn off", "Spegni", "Apagar", "Eteindre", "Ausschalten", "Desligar"},
	{"HOLD TO OPEN", "TIENI PER APRIRE", "MANTEN PARA ABRIR", "MAINTIENS POUR OUVRIR", "HALTEN ZUM OFFNEN", "SEGURA PARA ABRIR"},
	{"TAP TO OPEN", "TOCCA PER APRIRE", "TOCA PARA ABRIR", "TOUCHE POUR OUVRIR", "TIPPEN ZUM OFFNEN", "TOCA PARA ABRIR"},
	{"DOUBLE TAP TO OPEN", "DOPPIO TOCCO PER APRIRE", "DOBLE TOQUE PARA ABRIR", "DOUBLE TOUCHE POUR OUVRIR", "DOPPELT TIPPEN ZUM OFFNEN", "TOQUE DUPLO PARA ABRIR"},
	{"LISTENING", "TI ASCOLTO", "TE ESCUCHO", "J'ECOUTE", "ICH HORE", "A OUVIR"},
	{"THINKING", "STO PENSANDO", "PENSANDO", "JE REFLECHIS", "ICH DENKE", "A PENSAR"},
	{"ERROR", "ERRORE", "ERROR", "ERREUR", "FEHLER", "ERRO"},
	{"INFO", "INFO", "INFO", "INFO", "INFO", "INFO"},
	{"Juno needs the glyphOS app open on the phone (then you can lock it). Open the app and hold the bar again.",
	 "Juno ha bisogno dell'app glyphOS aperta sul telefono (poi pu\xf2 anche bloccarlo). Apra l'app e tenga di nuovo premuta la barra.",
	 "Juno necesita la app glyphOS abierta en el tel\xe9" "fono (luego puede bloquearlo). Abra la app y mantenga pulsada la barra otra vez.",
	 "Juno a besoin de l'app glyphOS ouverte sur le t\xe9l\xe9phone (vous pouvez ensuite le verrouiller). Ouvrez l'app et maintenez la barre \xe0 nouveau.",
	 "Juno braucht die glyphOS-App ge\xf6" "ffnet auf dem Telefon (danach k\xf6nnen Sie es sperren). \xd6" "ffnen Sie die App und halten Sie die Leiste erneut.",
	 "O Juno precisa da app glyphOS aberta no telefone (depois pode bloque\xe1-lo). Abra a app e mantenha a barra premida de novo."},
	{"WARNING", "ATTENZIONE", "AVISO", "ATTENTION", "HINWEIS", "AVISO"},
	{"TRANSLATING", "TRADUCO", "TRADUCIENDO", "JE TRADUIS", "ICH UBERSETZE", "A TRADUZIR"},
	{"TRANSCRIBING", "TRASCRIVO", "TRANSCRIBIENDO", "JE TRANSCRIS", "ICH SCHREIBE MIT", "A TRANSCREVER"},
	{"Tap and speak, or hold the right bar anywhere", "Tocca e parla, o tieni la barra destra ovunque", "Toca y habla, o manten la barra derecha", "Touche et parle, ou maintiens la barre droite", "Tippen und sprechen, oder rechte Leiste halten", "Toca e fala, ou segura a barra direita"},
	{"Hold the right bar: Juno", "Tieni la barra destra: Juno", "Manten la barra derecha: Juno", "Maintiens la barre droite : Juno", "Rechte Leiste halten: Juno", "Segura a barra direita: Juno"},
	{"UPDATING", "AGGIORNAMENTO", "ACTUALIZANDO", "MISE A JOUR", "UPDATE", "A ATUALIZAR"},
	{"RESTARTING", "RIAVVIO", "REINICIANDO", "REDEMARRAGE", "NEUSTART", "A REINICIAR"},
	{"INSTALLED", "INSTALLATO", "INSTALADO", "INSTALLE", "INSTALLIERT", "INSTALADO"},
	{"SOFTWARE UPDATE", "AGGIORNAMENTO SOFTWARE", "ACTUALIZACION DE SOFTWARE", "MISE A JOUR LOGICIELLE", "SOFTWARE-UPDATE", "ATUALIZACAO DE SOFTWARE"},
	{"LEFT ARM", "BRACCIO SINISTRO", "BRAZO IZQUIERDO", "BRANCHE GAUCHE", "LINKER BUGEL", "HASTE ESQUERDA"},
	{"RIGHT ARM", "BRACCIO DESTRO", "BRAZO DERECHO", "BRANCHE DROITE", "RECHTER BUGEL", "HASTE DIREITA"},
	{"OPEN GLYPHOS ON THE PHONE FOR THE TIME", "APRI GLYPHOS SUL TELEFONO PER L'ORA", "ABRE GLYPHOS EN EL TELEFONO PARA LA HORA", "OUVRE GLYPHOS SUR LE TELEPHONE POUR L'HEURE", "OFFNE GLYPHOS AM TELEFON FUR DIE UHRZEIT", "ABRE O GLYPHOS NO TELEFONE PARA AS HORAS"},
	{"NO TIME YET", "ORA NON IMPOSTATA", "SIN HORA", "PAS D'HEURE", "KEINE UHRZEIT", "SEM HORAS"},
};

const char *tr(const char *en)
{
	if (!shell_lang || shell_lang >= LANG_COUNT || !en) {
		return en;
	}
	for (size_t i = 0; i < sizeof words / sizeof words[0]; i++) {
		if (!strcmp(words[i][0], en)) {
			return words[i][shell_lang];
		}
	}
	return en;
}

bool tr_any(const char *word, const char *en)
{
	for (size_t i = 0; i < sizeof words / sizeof words[0]; i++) {
		if (!strcmp(words[i][0], en)) {
			for (int k = 0; k < LANG_COUNT; k++) {
				if (!strcmp(words[i][k], word)) {
					return true;
				}
			}
			return false;
		}
	}
	return !strcmp(word, en);
}
