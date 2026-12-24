# Changelog

## Unreleased

- **Removed**: the home integrations — LG ThinQ appliances (the fridge), the LG webOS television
  and the Iliadbox/Freebox router — and the iPhone Shortcuts tool. The Settings → Home section,
  its keys and Juno's tools for them are gone; nothing else changes.

- **Cyrillic on the lenses**: the reading fonts (text, labels, Juno's words) now carry the Cyrillic
  letters — Russian with ё, Ukrainian (є і ї ґ), Belarusian and Serbian (U+0400–U+045F): 98 letters
  a font. Notifications, Dashboard lines (news, headlines), app names and Juno's answers in Cyrillic
  are drawn as they come: the glasses read UTF-8 for those letters too (as they do for Latin-1 ones),
  and a text cut at a byte limit (a tab name, a Dashboard line) cuts at a whole letter, never half
  one. `tools/mkfont.py` takes `$INTER_DIR` where Inter is, on any system.

## 1.1.4 (2026-12-14)

- News: the news of the town you are in comes first, found by itself (the phone's position);
  "Translating" no longer shows for headlines already in your language; the headlines and the
  article are brighter, with more space between the article's lines;
- Captions and the Translator understand better: they wait for the end of a sentence (a real
  pause, or eight seconds) instead of cutting every three seconds in the middle of words; the
  language being spoken is kept from one sentence to the next instead of guessed anew on two
  seconds of sound; Captions shows what is being said meanwhile, dim, until its sentence is done;
- Notes: a list written on the iPhone (whose keyboard turns "- " into "– "), or one thing per line,
  is ticked off item by item, all of it;
- Juno: what needs a tool (the fridge, the weather, a list) goes to the larger model, which calls
  it; a recipe, a table or a chart has a subject of its own; "other" no longer hands the model all
  forty tools (a prompt of 24,000 characters, and iOS closed the app);
- **Captions**, a new app: what is said around you, written on the lenses as it is said, in its
  own language. It listens from the moment it opens; a double tap clears the page. Juno opens it
  ("open the captions", "apri i sottotitoli"). It takes the place of the old Transcribe app;
- **local only**: the online language models are gone (ChatGPT, Claude, DeepSeek, their keys, the
  settings for them). Speech and answers run on the phone, or on a computer of yours at home.
  Settings saved before, with a service or a key in them, go back to the phone's own models and
  the keys are dropped;
- **Settings → Home**, optional and on its own: LG ThinQ appliances, the LG television, the router,
  each in its own card. What is left empty Juno has no tools for (it used to ask for a token nobody
  had);
- battery: the phone's connection rests with the lens (asleep for twenty seconds, the arm answers
  one turn in five, and every turn again the moment anything happens), and glasses lying still
  have their head watched four times less often. The arm's log says "resting" when it does;
- the phone app: every text now has its Italian, Spanish, French, German and Portuguese (some
  eighty did not, in one language or all; `make check-i18n` keeps it so); Juno's question field
  has the whole width; a stock's name is no longer cut to one letter; a table's values stay on
  one line;
- Juno's bar charts: a label no longer runs under its bar, and a unit that is a word has its
  space ("6200 steps"); the News list sits lower under its title; the Translator's last English
  line on the lenses is translated;
- the simulator can be asked, spoken to and placed on a map (POST /ask, /say, /gps, /call on the
  runtime's port), and `tools/demo.py` films every app and Juno in a made-up world
  (`tools/demo/world.mjs`): the site's films;
- a [disclaimer](DISCLAIMER.md), in the README, on the site and in the installer, which now wants
  a typed "yes"; the site (docs/) shows every feature;
- credit where it is due: glyphOS took code from JohnRThomas's open-source G1 firmware (the network
  core is his): in the README's credits, on the site, in firmware/net_core/README.md;
- for TestFlight and the App Store: `scripts/companion.sh store` builds the app without the location
  service kept on to stay awake (it stays alive on the Bluetooth link), with glyphOS's version and
  a build number of its own; the app's iOS version is glyphOS's in every build; a privacy page on
  the site; docs/RELEASING.md says how a version is released, start to end.

## 1.1.3 (2026-12-13)

- "put Stranger Things on Netflix", "a lo-fi playlist on YouTube": found by name and opened on the
  television by the link those two apps take (the others only open);
- Stocks: on a company's page the figures no longer sit on their labels (one column, each value
  under its label); News: the line under a headline no longer touches it or the frame;
- the app's own lens said 1.1.2 in an app and glasses at 1.1.3: it is built again with every
  version now (scripts/version.sh);
- the television: channels (up, down, a number, a name), the remote's buttons to move inside an
  app, text into its search box; the fridge: a warning with a setting that is not safe for food;
- the right arm's touch bar: a controller that does not start has its power cut for real and
  given back (the bus held low meanwhile) before its firmware is written again. Its registers
  read different garbage at every start, as a chip does that browned out and never lost power.

## 1.1.2 (2026-12-13)

- Juno's sign turned off-centre while thinking; the app's lens showed the Home, lit, over glasses
  whose screen was off (and an empty battery); a bar touched by mistake was "Grazie." (what Whisper
  writes when nobody speaks: such a transcript is now nothing heard);
- the home connection: Juno says whether the internet answers and how the line is as the router
  (Iliadbox) sees it, and restarts the router when asked (its own local API, at home only);
- Juno runs a shortcut of the iPhone's Shortcuts app by name;
- the television (LG, webOS): Juno turns it on and off, sets the volume, opens an app or an input,
  pauses, straight to it on the home network (its address in Settings, Keys);
- the Translator runs by itself from when it opens to when it is left (no pause), and has a
  language to translate into of its own;
- Translator and Teleprompter have their icons on the lenses;
- Translator: the iPhone's own translator (on the phone, at once) does the translating, the
  language model only where its languages are not downloaded; what was said shows at once, above,
  under its language's name in the user's language, a hairline, and the subtitles below;
- the right arm's touch bar: what goes wrong starting its controller is kept and said again in
  the log every five minutes (the lines of the start were gone by the time the log was read), and
  the microphone no longer fills the log at every touch.

## 1.1.1 (2026-12-13)

- a notification that comes in is read on the lenses: who and what, on Juno's panel, the screen lit
  for it and off again right after (only a screen that was off; not if the head went up meanwhile);
- a call coming in: who, for as long as it rings; the left bar held refuses it on the iPhone;
- the glasses on the phone: with no glasses connected, the app's own lens is the glasses (glyphOS
  itself, as the right arm runs it). The apps, the Home and Juno work on it; the two bars under it
  are its touch bars. The real glasses connecting take over;
- Juno through the phone's microphone: "Speak" on its page (or the right bar held, on the phone);
- the house: Juno reads and sets LG's appliances (the fridge: how it is, its temperatures, express
  freeze) through LG's ThinQ Connect API, with a token of the user's own in Settings, Keys;
- Stocks: what is typed in the list is looked up — a ticker as the broker shows it ("VGLA"), an
  ISIN ("IE000VAHT5T0") or a name — and the symbol the prices are under is the one kept.

## 1.1.0 (2026-12-12) — the battery

The arms' own log said it: with the screen off, the microphone off and no phone, an arm lost one
to two percent every five minutes. Nothing was ever switched off.

- the panel's power goes off three seconds after the lens goes black, and comes back (a tenth of
  a second) when there is something to show. Until now a dark lens was a panel powered and
  scanning black, all day;
- with the lens asleep the arm looks around 20 times a second (the master, for the head) or 4
  (the slave, and either arm in the case), not 50. A touch, a message or the other arm's view
  still wake it at once;
- no serial port: nothing is wired to it, and left listening it kept the fast clock running;
- glasses lying still go dark after 45 seconds, and stay dark until they move. "Still" is now
  measured from where they last moved, not from one reading to the next (that was the sensor's
  noise: glasses on a table "moved" for ever), and going dark no longer counted as moving (which
  lit a lens lying face up again a moment later, for ever);
- a lit lens turned on its side (folded in a hand, in a pocket) goes dark: sideways was only
  asked before lighting.

## 1.0.9 (2026-12-12) — the phone hot and Juno deaf after every update; the app tidied

- after each install of the app iOS throws away what Core ML compiled for the Neural Engine,
  and Whisper's first load compiled it again: minutes with the phone hot, "loading the
  transcription…" and Juno deaf. Now a new build starts Whisper on the GPU in seconds, and the
  compiling is done half a minute later behind the one already hearing (with 3 GB free, which
  this phone has), the two swapped when it is done;
- the GPS was on all day. What keeps the app running with the phone locked was the location
  plugin's watcher, which always asks for the best accuracy; and the Navigator's own watcher,
  started by opening its page or looking for a place, was never stopped. Now the iPhone keeps
  the app going on the coarsest position (the masts and the Wi-Fi, the GPS off), and the
  Navigator's GPS goes off by itself a minute and a half after a look, unless a route is on;
- the Home is not among the apps: "Customize the Home", in the glasses' card, opens its layout;
- an app on the lenses is closed from the phone: its page's button reads "Close on the glasses",
  and a tile with no page of its own, tapped while it is on the lenses, closes it;
- "Make your own widget" is gone (it made nothing the widgets do not already do);
- a tile's glow no longer runs for ever (a shadow redrawn at every frame, for nothing);
- some twenty lines of the app that were still in English in the other five languages.

## 1.0.8 (2026-12-12) — "start translating"

- said to Juno ("inizia a tradurre", "avvia il traduttore", "start translating", or any way the
  model understands it): the Translator app opens, listening at once, and goes on by itself until
  it is paused (a tap) or left. Juno's own panel no longer does the translating.

## 1.0.7 (2026-12-12) — fewer apps, two that matter

- gone: Agenda (the calendar is on the Dashboard), Lists, Stopwatch, Focus, Prompter; the Timer is
  not among the phone's apps again (Juno keeps it, at the top of every screen);
- lists are part of Notes and of Juno: a note with "- " lines is ticked off on the glasses (tap
  the next item, double tap ticks it; the tick is kept in the note), and Juno adds to a list,
  ticks, unticks, removes and reads what is left (`list_item`: "add milk to the shopping");
- the stopwatch is Juno's (`stopwatch`: "start a stopwatch", "a lap", "how long has it been?");
- **Translator** (apps/translate, back among the phone's apps): whatever language is spoken
  comes up in the user's — the app's language, the one the Dashboard and every app are in — as
  subtitles, in pieces of three seconds at most; the newest line bright, the ones before above
  it, what was actually said small at the top. Tap: pause. Double tap: a clean page;
- **Teleprompter** (apps/teleprompter): the speech is written in the phone app; on the glasses
  it hears the user read (2.5 s pieces, in their language), finds the words in the text — from a
  little behind to seventy words ahead, the nearest match — and scrolls to them. Tap: a line on
  by hand. Double tap: listening on and off.

## 1.0.6 (2026-12-12) — the sign on the lenses, six more apps, and everything to hand it to others

The glasses
- the boot splash draws glyphOS's sign (the open ring, its four bars growing) where the glasses
  were drawn; the ring is six circles and a clip, a twentieth of the list the old drawing took.

Apps (they run on the phone, as the others do)
- Agenda: the day's events from the phone's calendars; tap the next day, double tap today;
- Lists: every note with "- " lines is a list to tick off, the ticks kept in the note ("- [x]");
- Stopwatch, with laps; Focus, 25 minutes of work and 5 of break, saying so when a part ends;
- Prompter: a note a few lines at a time, turning its own pages at the pace of speech;
- Timer: it was an app all along, and is among the phone's now.

The app
- Juno's page lists what Juno can do, each thing with how to ask for it, and the languages:
  Italiano, English, Español, Français, Deutsch, Português — every line in all six.

For everyone else
- `installer/`: `install.py` (macOS, Windows, Linux) with `install.sh` and `install.bat`. It makes
  its own Python environment, downloads the latest release and sends it to both arms;
- `release/` holds each build's package, the bridge and the version; pushed to main, GitHub makes
  the release from them (`.github/workflows/release.yml`), with the changelog's part as its notes;
- `docs/index.html`: the site (English and Italian), for GitHub Pages from /docs;
- `tools/demo.py`: a film of glyphOS from the simulator with the apps running — the one in the
  README (`docs/media/glyphos-apps.mp4`). The runtime opens an app on `POST /open?app=Name`;
- the README: installing, what Juno can do (English and Italian), the languages, the apps.

## 1.0.5 (2026-12-12) — Juno uses its tools; one page turn everywhere; the app redone in parts

Juno
- on the phone's own model it first says what the request is about (one word: places, stocks,
  news, weather, the Dashboard, notes, time, apps, mail, the web, other) and then gets only that
  subject's tools — three or four instead of thirty. Given all of them it often answered from
  memory ("Hazama is not a place in Milan", a headline nobody wrote);
- every tool it runs is logged with what it was given and what it answered;
- places: what was said is tried as said, then as it may have been meant — without the venue's
  street and town, with "via" in front, with or without a silent first letter ("Azama");
- "open Stocks on Microsoft": the app opens on that company's chart, and follows it if it did not;
- "the news": today's headlines from the user's own sources (todays_news), not invented ones;
- getting ready: one sentence saying what it is doing and that Juno will say when it can hear.
  No seconds, on the phone or on the lenses (every figure shown was wrong).

The glasses
- one page turn in every app (Weather, Stocks, News, Notes, Notifications): the page on show
  sinks and is wiped from the top, the next comes down behind the same edge.

The app
- the sign: an open ring with four bars of sound. The logo (docs/logo.svg), the app's icon, the
  splash, and Juno's face on its page, moving as it listens, thinks and answers;
- Juno's page: its state at the top ("Ready", or "Not ready yet" and why), the talk with each turn
  at its own height and tables that stay inside their bubble, the audio tools folded away;
- Settings: "Juno's resources" (AI model, transcription model) and "Keys (optional)" — OpenAI,
  DeepSeek, Anthropic, each used only for its own service;
- the Home's cards and tiles come in one after the other; what is tapped answers.

## 1.0.4 (2026-12-12) — the microphone left on, and Juno talking to itself

- the right arm's microphone stayed on all day: a finger on a bar primes it for Juno, and the
  left bar's "finger off" could be lost between the arms. Priming now ends by itself after 4 s;
- the arm logs its battery every five minutes, with how long the screen was lit and the
  microphone on in between;
- Dashboard lines keep their accented letters ("capacità" was drawn "capacit?");
- Stocks: each figure under its label (a long range ran into "MIN-MAX OGGI");
- Juno: an answer written about the user instead of to him ("Chiedi all'utente se intendeva…")
  is said again by the model, to the person; its panel goes away sooner (2.5 s + 45 ms a letter,
  14 s at most; it was up to 25 s); "Giono" is its name too.

## 1.0.3 (2026-12-12) — an arm that says why it fell over

- the arm's log is kept in RAM that a restart leaves alone: after a fall, its last lines are
  still there (before the next "*** Booting"), read as before with `scripts/glasses.sh log R`;
- every start says why it started ("started (reset reason 0x..)"), not only the second in a row;
- the head-up line also says the most heap ever in use: the figure needed before taking RAM back
  from the 192 KB heap (the firmware is at 97.8% of its RAM);
- `scripts/build.sh` builds the bridge with every build, and `scripts/update.sh` falls back to
  it by itself (`scripts/unblock.sh`) when the glasses will not take the full image.

## 1.0.2 (2026-12-12) — why 1.0.0 would not take an update, and the way out

Found, not guessed: built again exactly as 1.0.0 was, its last variables end at 0x200702C0. From
0x20070000 on, 64 KB of RAM belong to both cores of the chip: it is where the network core puts
every Bluetooth packet it hands to the application. `prj.conf` said that area was 8 KB at the top
(`CONFIG_RPMSG_NRF53_SRAM_SIZE=0x2000`), so the linker believed the application could grow to
0x2007e000 and never complained. Up to 0.9.9 it ended below 0x20070000 by luck. 1.0.0 added 10 KB
(the longer sound queue) and went 704 bytes past it.

What sits in those 704 bytes: the headers of Bluetooth's last outgoing buffers, the record of the
open connection (ATT), the pending requests, the display server's event queue. One packet in 32
from the network core lands exactly there. A short one overwrites things not in use; one longer
than about 130 bytes overwrites the connection's record, and the arm falls over at the next thing
it does with it. An update is thousands of long packets: 1.0.0 could not survive one. That is
also why 64-byte writes got furthest, why a left arm sometimes did not come up, and why the phone
link was shaky on 1.0.0. None of the earlier explanations (the erase, the radio, the logging, the
redraws) was the cause.

- the shared area is declared at its true size, 64 KB: the application's RAM ends at 0x20070000
  and a build that does not fit fails to link ("region RAM overflowed") instead of shipping;
- the firmware is now at 97.8% of that RAM (10 KB free): anything that adds static RAM has to
  take it from somewhere, the 192 KB heap first;
- `firmware/src/bridge.c`, `scripts/build.sh bridge`: glyphOS with updates only, 160 KB instead
  of 400. On 1.0.0 an upload reached 160 KB about one time in two, so the bridge gets in within a
  few tries, and from the bridge the real firmware goes in normally;
- `scripts/unblock.sh` does both steps, one arm at a time, trying again by itself;
- `ota.sh flash --fresh` (restart the arm, send at once) and `--goes N`; `ota.sh flash` with no
  file never picks the bridge;
- with 1.0.1's changes, which never reached the arms: the progress screen every tenth, the sound
  queue back to 1.3 s. Logging is immediate again (the lean build was for a cause that was not it).

## 1.0.0 (2026-12-10) — where this stands

The glasses run 1.0.0 and work. The app is 1.0.0 and matches them. The change that mattered — the
15–30 ms connection, which stops a seventh to a half of what is said being lost on the way — is in
1.0.0 and already on them.

What is written but not on them, waiting for a flash that will go through:
- the progress screen redrawn every tenth of the image instead of every hundredth, and the other
  arm told as rarely;
- logging deferred instead of immediate, so no log line blocks a thread mid-update;
- the sound queue back to 1.3 s (86.73% of the arm's RAM instead of 88.85%).

What we learned about why flashing fails, which is where to start next time:
- it drops 0.3 to 1 second in, whatever the speed — the first touch of the external flash;
- erasing that flash blocks the arm for seconds and the link goes with it;
- the arm restarts during the upload and loses the offset it had reached (59%, 77%, then back to 3%);
- while one arm takes an image it tells the other a hundred times, and the arm that is listening
  lights up and takes the radio with it: 49 KB/s with the other arm dark, 0.2 KB/s awake;
- the counter that walks an arm into safe mode lives through a restart but not a power cut, and
  safe mode clears it on the way in — so an arm that restarts mid-flash comes back awake.

Tools that came out of it and are worth keeping: `ota.sh safe`, `--gentle`, `--erase`, and an
upload that resumes and keeps going while it is gaining ground.

## 1.0.1 (2026-12-10) — the one that can be flashed

The update slot is in the external flash. Every hundredth of the image the arm redrew the progress
screen and told the other arm over their own radio — at full speed, three times a second, while
writing to that flash. It went down and restarted before a tenth of the image was in, and the
offset went with it: 59%, then 6%, then 3%.

Both now happen every tenth of the way instead: ten times less of it while the flash is being
written. Everything else as in 1.0.0, with the sound queue back to 1.3 s.

Once this one is on the arms, flashing is ordinary again.

## 1.0.0 (2026-12-10) — the app, again

The glasses have run 1.0.0 all evening and they are fine. 1.0.1 only gave back the 10 KB of RAM
the sound queue had taken; the one change that matters, the 15–30 ms connection that stops a
seventh to a half of what is said being lost on the way, is already in 1.0.0 and already on them.
So the app carries this evening's work under the number the glasses have, and nothing has to be
flashed tonight.

Why flashing kept failing, for when we come back to it: the arm asks for encryption on every
connection from a host it has a bond with, and it has no way to forget a bond. If the Mac's side
of that bond is gone, the request fails and Zephyr drops the link — connect, refuse, drop, over
and over, which is what the lens turning off and on with every attempt was showing.

## 1.0.1 (2026-12-10)

- Compiling for the chip is no longer the first thing the app does. It is minutes of Core ML with
  the whole phone behind it, and run first thing it took the start of the app with it: one arm of
  the glasses connected and the other did not, head-up brought nothing up, and "connect" found no
  glasses at all — until the compiling finished, when everything came good at once. It now waits
  half a minute, long enough for the glasses to be found and connected.
- The box under the splash is gone. The glasses say it where it matters: hold the bar and Juno
  tells you it cannot hear yet, with how long is left.
- The sound queue on the arm is back to 1.3 s. 2.6 s cost 10 KB of static RAM and took the arm to
  88.85% of what it has, which is not a thing to spend on a queue that a 15 ms connection hardly
  fills. Back to 86.73%.

## 1.0.0 (2026-12-10)

Two numbers from the debug log, and what was behind them.

- **14% to 42% of what was said was lost on the way.** With the microphone on, the arm asks the
  phone for a 15 ms connection — as 15 and 15. Apple's rule is that the maximum must be at least
  the minimum plus 15 ms, so iOS threw the request away without a word and the connection stayed
  at 30 ms, where fifty pieces of sound a second do not fit beside the lenses' own traffic. It now
  asks 15 to 30, which is allowed, and iOS settles on the shortest it can give.
- And 2.6 seconds of sound can wait for Bluetooth instead of 1.3: a stall longer than the queue
  threw away the oldest piece, which is the beginning of the sentence.
- **"ane": false with no reason given.** The chip gets three goes instead of two, a go only counts
  once it has really begun, a go that succeeds gives the others back, and what went wrong is kept
  and written in the debug log. Until now it simply said false, which could have been anything.

## 0.9.9 (2026-12-10)

- "The on-phone model is not downloaded yet" with both models on the phone: the check ran before
  the falling back, so being asked for one of the two it refused outright instead of using the
  other, which was right there. Either one will do now, and the refusal says which files it looked
  for, so it can be read rather than guessed at.

## 0.9.8 (2026-12-10)

- The splash waits for downloads and for nothing else. Compiling for the chip and loading Whisper
  are minutes in which the whole app works except Juno's ear; held against the door they gave a bar
  that ran to 100%, dropped back to nought and round again, with no way in and nothing saying what
  was happening. Now the app opens, and Juno says for itself that it cannot hear yet — on the
  glasses when the bar is held, and in the app, with a word when it can.
- The bar says what it is doing and the percentage beside it.
- Nothing moving for three quarters of a minute and the app opens anyway, whatever the reason:
  never locked out.
- The debug button copies at once: a tap takes the app's own log, which is the one that says what
  went wrong. The arms' own logs, which are the minute of waiting that made the button look dead,
  come with a long press.

## 0.9.7 (2026-12-10)

- The screen no longer refuses to come on because of how the head is held. Tilted far from upright
  the glasses were taken for put down: the screen went off and stayed off, and nothing brought it
  back — not head-up, not a message, not Juno, not even "turn it on" from the app. Lying on one's
  back looking at the ceiling counts as tilted, and that is a fine way to wear them. The case is
  what saves the battery, and it still does.
- Listening and thinking say nothing in the panel: the sign at the right is alive for both, and the
  row is left to the words — what is being said while it is said, then the question. Only what
  cannot be guessed is written (an error, a warning).
- The panel goes out to the edges of the lens and down to the top row: 32 px wider and 28 taller,
  so a drawing has nearly the whole screen.
- The forecast fits one page: four facts at most, and the fifth no longer lands on a page of its
  own with its value cut to "10° poco nuvo…". What it is doing now is on the Dashboard already.

## 0.9.6 (2026-12-10)

- On the phone itself from the start: a new install answers and listens with its own models, with
  no key, nothing to pay and nothing to set up. A server of your own (Ollama on a Mac) or a paid
  one are still there in the settings for anyone who wants them.
- Four facts go two and two, not three and one: the forecast's fourth sat alone under a row of
  empty space.

## 0.9.5 (2026-12-10)

- The top row is left alone while Juno works. Its own panel is up the whole time it is working and
  already shows the sign, large and clear; drawn in the top row as well it was a sign too small to
  read, in the battery's place, with the battery left in pieces beside it. Whisper's countdown
  still draws there as before (measured: the corner is pixel for pixel untouched now, and the
  countdown still appears).
- Leaving the app with a question in flight on the phone's own model drops it, with a line saying
  so, instead of leaving Juno on THINKING for ever with nothing else possible until the app was
  force-closed — and the memory it held goes back. A question Claude is answering is left to run.
- Claude whenever the phone has a connection, if the switch is on (Settings → Intelligence): the
  phone's own model then only answers with no line out, or when Claude cannot. Off screen it asks a
  small Claude (Haiku), which is quick and costs little for a pocket's question.
- The splash: the bar alone, no words and no way past it — there is nothing to use until it is
  done. And no bar at all for a wait too short to notice.

## 0.9.4 (2026-12-10)

- **It draws again.** A tool having done the work meant the drawing was never even looked for: a
  carbonara and tomorrow in Rome came back as a line of words with empty lenses, because that way
  out only ran when no tool had. It runs in both now.
- The forecast is drawn from the figures the weather tool already fetched, not from the model's
  words: one day as sky, min, max, rain and now; several as a table of days. In the user's
  language, day names included.
- Its name, heard any which way. Right after a greeting, "ciao giorno", "ciao Giù", "ehi uno",
  "Ciao Giugno" are all Juno — and only right after a greeting, so "che giorno è oggi",
  "buongiorno" and "giugno è il mese più caldo" are left exactly as they are.
- The words appear while you speak again: one slow pass used to put them aside for two minutes, and
  before the chip was ready every pass was twenty seconds, so they never came back at all. Half a
  minute now, and it heals itself.
- The splash stays until the app can really be used: it goes on past the downloads, waits out the
  one-off compiling for the chip, and then waits for Whisper to be loaded — downloaded is not ready,
  and until it is, holding the bar does nothing.

## 0.9.3 (2026-12-10)

- **Nothing on the phone is opened without a yes.** Asked the weather in Como, it opened the phone's
  Maps, the way to a theatre, by public transport. Both of the things that reach off the glasses —
  the phone's Maps and the phone's apps — are now armed and left there: Juno asks, word for word,
  and only the user's own yes carries it out. Juno is also told plainly to do what was asked and
  nothing beside it: not understanding is said, not answered with something else.
- Navigation navigates. It said "here are the directions, sir, to Milano by car" and nothing
  happened: the place was found anywhere nearby rather than by the name asked for ("Azama" became
  "Milano"), and the Navigator was never put on the lenses. Now the name has to answer to the one
  asked for, two places of that name are read back to pick from, none means asking where it is —
  and when the route starts the Navigator comes up with it.
- The busy sign stayed up through a question again: a download ending took it away mid-question,
  because the question and the setting up shared one flag between them. They are counted now.
- Hearing the last audio again plays it once: each tap used to start another copy over the ones
  already going.
- Setting up happens before the app, not behind it: the splash stays, says what it is downloading
  with a bar, waits out the one-off compiling for the phone's chip, and only then lets the user in.
  No Wi-Fi, or anything failing, and there is a way through to the app with the rest arriving behind
  it — never shut out.

## 0.9.2 (2026-12-10)

- Xcode: the memory check read the loaded model's name from outside the actor that owns it. It is
  now the actor's own, asked for where the answer is already waiting on it.

## 0.9.1 (2026-12-10)

Everything that could be made quicker on the phone, and guarded so nothing breaks.

- The talk's memory in 8 bits with flash attention on the GPU: half of what it was, and attention
  in one pass. If the chip will not have it, or it ever fails once, 16 bits again for good — no
  answer dies twice for this.
- Room for 6144 tokens instead of 8192: at 8192 the larger model's talk alone was over a gigabyte
  of memory held for the whole answer, which is what iOS was closing the app for. The question is
  still cut to keep Juno's instructions and the newest words.
- Three threads, not five: the four small cores are worse than no help here (the work waits on
  memory, not on arithmetic), and the question is read in five goes instead of nine.
- The larger model is only asked for when the memory is there for it; otherwise the smaller one
  answers, where before the app was closed mid-answer.
- Whisper is made ready for the phone's chip at once, as its own phase, instead of a minute later
  and only if nothing else was happening — which on a fresh install meant never, so it stayed on
  the GPU fighting the model for it. While it compiles, Juno says how long is left and does not
  take a question: nothing can run beside it, and letting one through closed the app.

## 0.9.0 (2026-12-10)

- Asking something else while Juno is still writing now drops the old answer instead of leaving it
  to hold the phone. The log showed one answer taking 160 s while the next question waited behind
  it, and the app being closed by iOS in the middle of one. The phone's model is stopped where it
  stands, both while it reads the question and while it writes.
- Less for it to read: the tools it is given shrank from 8.4 to 7.5 KB (the first question of all
  reads every character of them, and on the processor that is seconds a kilobyte).
- Juno's sign on the lenses while the app brings in what it needs the first time: on a fresh
  install that is minutes of downloading, and nothing said so (the countdown only started once
  Whisper was downloaded and loading).

## 0.8.9 (2026-12-10)

- The answer no longer appears, vanishes and appears again (four times for one question, per the
  log): the words the model writes are shown under THINKING as it writes them, not as the answer.
  Nothing is taken back; when it is really finished, the panel turns into the answer.
- With the phone in a pocket Juno took two minutes and looked stuck. Now:
  - one call to the model there, not three (the retry for an empty answer was a minute more);
  - Claude answers everything off screen when a key is set (Settings → Intelligence, a switch
    under the key, on unless turned off): seconds instead of minutes, and only off screen — with
    the app on screen the phone answers by itself, as before;
  - nothing after three minutes: Juno says so, instead of sitting on THINKING for ever;
  - the log says how long each round of the model took, so a slow answer can be traced.
- "Sostituisci il simbolo di Microsoft con quello di Nvidia" was answered "il grafico è già nella
  Home": the model had left out which company. The tool now says what the chart shows and asks
  for the company, so the model calls again instead of giving up.
- "Leggimi la lista della spesa" opened the Notes app and left the user there: reading a note is
  read_note, and the app opens only when asked. Both tools now say so.
- Juno's sign at the top right of the lenses whenever it is doing something, wherever you are and
  whether or not its panel is up: no more wondering if anything is happening (link v2: L2_WAIT
  kind 1). It goes by itself if the app stops saying so.
- A place that could be one of several near you: find_place reads them back, nearest first, for
  you to pick ("Azama" in Milan gives the two Milanese ones, not Okinawa). Juno asks the way to
  travel when you have not said.
- The way somewhere in the phone's Maps, from Juno: "aprimi le indicazioni in metro" — Maps knows
  the trains and the buses, which the glasses' own routing does not.

## 0.8.8 (2026-12-10)

- "Indicazioni per Azama" answered with Azumada, 11,589 km away: the search only leaned towards
  where you are, it did not stay there. Now a shop, a venue or a street has to be within reach,
  and of several hits the nearest wins; a place further off is taken only when it is called what
  you said ("Roma" is Rome 480 km away, "Azumada" is not "Azama"). Nothing near enough: Juno says
  so and asks where it is, or whether it heard the name right, instead of sending you across the
  world. A lost connection during the search is "not found" too, not an error out of nowhere.
- Juno may ask when it really needs to: at most two short questions in one answer (on foot or by
  car? which of the two?), then it does it. Having understood, it asks nothing. It cannot do
  public transport — car, bike and on foot — and now says so instead of pretending.
- Reading a note no longer opens the Notes app and leaves you there: Juno reads it where you are,
  and opens an app only when you ask it to. The same for everything it does for you.
- A shopping list drawn as a recipe with an empty "Steps" column beside it: a drawing with only
  one side to it is a list. And both its headings are in the user's language, on the lenses and in
  the app — they were in English.
- The notes' list in the app: a note whose first line is long ran off the card.

## 0.8.7 (2026-12-10)

- A page turn no longer slides the whole lens across: the new page takes the old one's place and
  rises a little into it, as the glance does going down the apps' list — quick, and little of it
  moves. (It also halves what a turn costs: two whole pages in one list could overflow it, and
  then the turn fell back to no animation at all.)
- Each app says what it is, in a line under its name in the apps' list: "Il cielo dove si trova",
  "Gli avvisi del telefono", in all six languages. Its glance (the weather now, the headline, the
  stocks) follows under it, as before.

## 0.8.6 (2026-12-10)

- "The model stopped", and the half answer that sat there frozen. Three things, all one story:
  - The talk's memory in 8 bits (0.8.3) was the cause: llama.cpp only reads a quantized one back
    with flash attention, and off the screen — on the processor, which is all a phone in a pocket
    has — it is not on. Back to 16 bits.
  - Off screen the phone has no Metal, so the larger model takes minutes a round: there the small
    one answers, in at most two rounds, with no second ask and no larger model behind it. An
    answer that claims what it did not do still says plainly that it could not.
  - Its words are shown as it writes them; when it then goes on to do something, the panel says
    THINKING again instead of leaving half an answer looking like the answer.
- The wait is at the top right of the lenses now, by the battery, with Juno's own sign and the
  time left, and the glasses count it down themselves. The timer's countdown moved there too, from
  the top centre: one place, two signs (link v2: L2_WAIT).
- "Aprimi WhatsApp": Juno opens another app on the phone by name — WhatsApp, Instagram, Spotify,
  Maps, Mail and the rest, or anything else by its own name.

## 0.8.5 (2026-12-10)

- The app sets itself up: on the first run it downloads Whisper and the two models by itself, in
  the background, in order, without being asked and without anyone waiting for it. Only on Wi-Fi
  (iOS holds the downloads back off it and waits for it to come back; nothing goes on the user's
  data), and it tries again every hour until it has them. The settings still change or delete any
  of it, as before.
- The apps and the Dashboard keep running with the phone locked, from now on: the setting was
  there but nothing ever turned it on, so everything stopped a minute after the screen went off.
  It is on unless turned off (Settings → Phone).
- The wait says what it is doing and how long is left, instead of "almost ready" for ever: the
  first load's estimate was 45 s when it really takes about two minutes, so it ran out at once
  and sat there. Now the estimate is honest, and the one-off compiling for the phone's chip says
  what it is and what it buys ("once only, about 4 minutes; it listens much faster afterwards,
  locked phone included"), in all six languages.
- Whisper's compiling for the Neural Engine: one model in memory at a time (it would have loaded
  a second copy beside the first, which is how the app was closed for memory before), a minute
  after the app starts, never while it is listening, and it keeps the model it made rather than
  loading it again. Its state is in the debug log (ane, aneUsed, stage).

## 0.8.4 (2026-12-10)

- Juno draws inside its own panel, and there is no Juno app any more. The panel grows for a table,
  a chart, a recipe or a list and shows it over whatever is on show, on both lenses, with the
  Dashboard still underneath; its title goes beside "JUNO" on the panel's first row. Tap: the next
  page, as ever; after the last, away. (Link v2: L2_JUNO_DRAW, the host's text, boxes and lines
  drawn by the firmware, so both arms draw the same thing. Said again every 2 s as its header
  alone, not the whole drawing.)
- The model draws instead of writing things out: the instructions told it to number its lines,
  which fought show_card, so it wrote a recipe out and nothing was drawn. Now anything with more
  than one thing in it goes to show_card with all its data, and the answer is one short sentence
  that introduces it.
- And when it writes one out anyway, it is still drawn: a recipe ("Ingredienti:" / "Preparazione:",
  in any of the six languages) becomes a recipe, "Label: value" lines become values with their
  labels.
- "Apri la borsa su NVDA" opens the Stocks app on NVDA: open_app takes what the app should open on
  (a company or its ticker, a note's title, a news source). It used to have no way to say it, and
  changed the Dashboard's chart widget instead.
- English answers to Italian questions are caught and put back into the user's language: the
  language test knew too few words to tell ("I've updated the chart widget on your dashboard."
  went through).
- Numbers in the user's language in the panel too, and "EUR" where the lenses have no euro sign.

## 0.8.3 (2026-12-10)

- Juno's card: what reads better drawn than said comes over the whole lens, on both lenses — a real
  table (columns sized to their cells, long cells cut), bar and line charts, facts side by side, a
  recipe with the steps on the left and the ingredients on the right, long lists. The model draws it
  (show_card, any layout, all the data) or writes a table or a list; the words above it, or on pages
  of their own when long. Tap: next page; double tap: back; on the last/first, it closes and the
  glasses go back to what was on show. The right bar held over it: Juno listens; a new drawing comes
  on the card, an answer in words closes it. Steps and ingredients never cut across two pages.
- Numbers as written in the user's language (decimal comma), whole when whole ("120", not "120.0");
  "€" shown as "EUR" (the lenses' fonts have no euro sign).
- The phone's models: tool calls read in every way they write them (Hermes JSON, Qwen 3.5's own XML
  `<function=…>`, Gemma's Python-like calls), never lost as text.
- Faster, everywhere:
  - Juno's fixed facts (where it runs, how it works, the apps) moved into its instructions, which the
    phone reads once and keeps on file: each question now reads ~600 characters, not ~2,600. No date
    in the instructions any more (it is in the question's context, with the time): nothing to read
    again each morning.
  - After a tool, the next round goes on from what the model already read (the rounds written back
    as the model wrote them; for Qwen 3.5, its state at the end of the question kept in memory):
    only the tool's result is read, not the whole question again.
  - The talk's memory (KV cache) in 8 bits with flash attention: half the memory and half the file
    to read back; 16 bits where a model or phone cannot.
  - Automatic: the larger model, already in memory, answers the quick questions too, instead of
    loading the small one and back (seconds each time).
  - Whisper on the Neural Engine: compiled for it once in the background (minutes, the first time;
    until then the GPU on screen and the CPU with the phone locked, as before), then used on screen
    and locked alike — several times quicker than the CPU, which was all a locked phone had. With room
    to spare, the phone's model stays in memory while Whisper listens (no reload before answering).
  - Live text spaced by how long it takes; none for a while when it is too slow, so the sentence
    never waits behind it.
  - The talk kept short (a long answer's drawing is not read again at every question).

## 0.8.2 (2026-12-10)

- The phone's model: Qwen 3.5, made for calling tools (Gemma was not trained on the format Juno
  uses: it answered "Analizza il dashboard e le informazioni che hai" to "indicazioni per…").
  Automatic (the default): Qwen 3.5 2B (1.4 GB) for quick things, Qwen 3.5 4B (3 GB) for the
  rest; each alone too; Gemma 3 4B and 1B still there. Its thinking aloud (<think>) skipped: it
  answers at once. A model whose memory cannot be cut back (Qwen 3.5's recurrent layers) starts
  from its instructions on file, not read again.
- Claude for the hardest requests, with the user's own Anthropic key (Settings → Intelligence,
  optional): the model hands over what is beyond it (ask_claude: hard reasoning, long writing,
  analysis), and what the phone's model fails at goes to Claude with the same tools. Only those
  requests go online.
- "Ho messo il meteo al posto delle notifiche" (was "al posto di le notifiche"), in every language.

## 0.8.1 (2026-12-10)

- Juno does what is asked, or says it cannot: a request to do something (open, put, take off, add,
  change, set, remember, start, write) that ends with no tool run is asked again, to do all of it;
  still nothing: "Non sono riuscito a farlo, signore" (it said "Comprendo" and left the Dashboard
  with an empty box). A question back to the user is let through.
- After an action the answer is what the tools say they did, in the user's language ("Ho messo la
  borsa al posto delle notifiche nella Home"), true by construction, plus the model's question if
  it has one; never the model's own account of it.
- The Dashboard tool: "togli X e metti Y" is one replace (same box), not a remove and a forgotten add.
- Juno with no app on both lenses: listening, then "Juno needs the glyphOS app", showed on the right
  lens only. The master tells the slave (the arms' link version 12: both arms must run 0.8.1).

## 0.8.0 (2026-12-10)

- The words quicker:
  - What was heard while still listening is used as it is when it covers the sentence (what came
    after it is silence, or almost nothing): no second pass, the answer starts at once.
  - Otherwise only the last stretch is heard again (from where the words kept so far end), not
    all of it.
  - Whisper does one pass (no more passes "hotter" when unsure: up to five more, most of the wait
    on a hard sentence) and no longer than a sentence needs. The live words every 0.9 s (were 1.1).
- Juno never says it did what it did not: an answer that says something was done ("apro la Borsa",
  "ho messo il meteo") with no tool run is asked again, to do it for real or to say it cannot; then
  "Non sono riuscito a farlo, signore." It said "visualizzo l'app della borsa" and opened nothing.
- The apps by the names the user knows them by ("Borsa" is Stocks), for the model and for opening
  them: "apri la borsa" was answered "Dov'è la borsa?".
- Automatic model: what asks to do something (open, put, add, set, remember, search) or for data
  (the weather, the stocks, the news) goes to the 4B (the 1B does not call tools well); the 1B
  keeps greetings, small talk and simple facts.

## 0.7.9 (2026-12-10)

- The phone's model, "Automatic" (now the default; the 4B chosen before became it): Gemma 3 1B
  (0.8 GB, about three times quicker) answers the quick requests, Gemma 3 4B the rest. A request
  is "deep" when it is long (more than 14 words) or asks a why, an explanation, a comparison,
  something to write, a plan, a calculation, several things at once; "quick" otherwise (a
  greeting, a short command, a simple fact). The 1B with no answer: the 4B, at once. Not
  downloaded yet: the 4B answers everything. Each model keeps its own instructions on file.
- Settings: Gemma 3 1B alone too; "Automatic" downloads (and deletes) both. The models' names in
  every language.

## 0.7.8 (2026-12-10)

- Juno quicker:
  - The answer on the lenses as it is written, a few words at a time (the phone's model sends it
    piece by piece), not after the whole of it.
  - Juno's instructions and tools (the same all day) read once and kept on file: when the model
    is loaded again (it is freed while Whisper works), it starts from them in a fraction of a
    second instead of reading them again at each question. The context (the time, the glasses,
    the Dashboard, the memory) goes with the question, so the instructions do not change.
  - The model loaded again as soon as Whisper has the sentence (while the app reads the words),
    not when the question is sent.

## 0.7.7 (2026-12-10)

- Juno reasons on every request: no more words picked out of the sentence before the model (the
  greetings, "torna alla home", the weather, the Dashboard, the stocks, the feeds, the mail, the
  apps' own commands, the memory). The model reads the whole sentence with its context (what is on
  the glasses, the Dashboard's layout, the stocks followed, the news sources, the weather's town,
  what was asked before), then acts with its tools, several if needed; when unsure it asks one
  short question; after an action it says in a sentence what it did. Only a reply to Juno's own
  question ("La apro in Mail?" "Sì") is taken as such.
- New tools for it: the Dashboard (add, remove, replace a widget, the bottom strip), the stocks
  followed, the news sources, the weather's town, a mail (drafted, opened only after a yes), its
  memory (keep a fact, find a past question), each app's own commands (app_command), translating or
  writing down (live_mode), and the Dashboard among the apps it opens. All tools always (they were
  chosen by words in the question).
- No web search ahead of the model: it searches when the question needs it.
- The phone's model: room for 8192 tokens (all the tools and the talk); a long talk loses its oldest
  part, never the instructions and tools at the start (it kept only the end).

## 0.7.6 (2026-12-10)

- The touch bars in the app: two buttons under the lenses' picture, L and R, that act as the bars
  do (a tap, a double tap, a hold and its let-go: the right one held is Juno listening until let
  go). Told to the right arm with the side (the gesture message has a second byte, 0 right / 1 left,
  and takes the let-go). In every language.
- Juno understands the weather question instead of cutting it into words: "che meteo fa a Milano il
  25 dicembre" answered "Non trovo dicembre". The quick path now only takes what it reads for
  certain (a town, today, tomorrow, a weekday); a date, a month, a number, or a "town" that is not
  one go to the model, which reads the whole sentence. Its weather tool takes a place now (it could
  only give the weather at home) and works out the date itself.

## 0.7.5 (2026-12-10)

- The app closing during Juno (Whisper, then the weather): iOS closed it for memory (JetsamEvent
  11:26, "fc-thrashing": 6.5 GB wired, the app the largest). The phone's model (Gemma) and Whisper
  were both in memory on the GPU. Now the model is freed before Whisper runs (and before it loads
  at start); it is loaded again from its file for the next question (a second or two).
- The lenses apart (the right on, the left dark): a state "on" that came while the left was still
  fading out left it fading, dark, with the view on. Now coming on stops the fade, and on each
  frame a lens that is on but dark (or with nothing on show) shows its page again. An arm that
  hears the other speak another link version says so in its log (update both).
- "Mi sto preparando": said once and away after 3.5 s (it stayed, its count going round 5-4-3 again
  and again); past the estimate "quasi pronto", never a new count. "Sono operativo" when ready.
- Juno: "What's up Juno" (Whisper writes "WhatsApp Juno"), "yo", "hey there", "good afternoon":
  greetings, answered as such ("Good morning, sir. How may I help you?").
- The language changed: every text follows, also those set from code already translated (the
  Whisper button stayed "Elimina" in English).
- Debug: copied natively (the page's clipboard refused after the seconds the arms' logs take:
  nothing could be pasted); "Reading the arms' logs…" while it gathers them.

## 0.7.4 (2026-12-10)

- One battery in the top bar: both arms' average, with its %.
- Status: the frame time is both lenses' average, to the half ms, the same figure on both (the
  slave tells the master its own; the arms' link version 11: both arms must run 0.7.4).
- Status's quick settings outlined, never filled: the one chosen bright.
- The Notifications app's icon: a real bell (knob, dome, rim, clapper). Weather: the sun behind a
  cloud when it has no weather yet (with the weather: as it is now).
- Debug: each arm's log from its start too (the boot: the touch controller), and the head lines
  say the controller's firmware version and whether glyphOS wrote it again at start.

## 0.7.3 (2026-12-10)

- Battery: glasses put down are not worn. Tilted more than 70 degrees from looking ahead (the
  calibrated pose, else a usual one) for 4 seconds: lying on a table, on a side, upside down,
  folded in the case or a bag. The screen goes off and stays off, as in the case: no head-up, no
  message, no Juno turns it on, until they are upright again (within 50 degrees, for 0.6 s).
  Looking up for the screen (~30-45 degrees) and down at a phone stay well within it. The old rule
  stays too: on and perfectly still for 2 minutes, off.
- The apps among the pages only while the glyphOS app answers on the phone: with it closed, or
  the phone away, they could not open anyway. The pages are then the Dashboard and Status; on an
  app's page when the app goes away: the Dashboard. They come back with the app.
- The apps: one page, a short list (a row each, small), the one chosen in a frame and a glance at
  it on the right (its tile, the weather, the headline, the stocks). Going down the list only the
  frame moves (160 ms): no page turn for each app. One mark for them under the pages. Page turns
  quicker: 360 ms (were 520).

## 0.7.2 (2026-12-10)

- The left lens showing "RIAVVIO" with a bar going 0 to 100, over and over, with no update: the
  update's figure travelled in byte 17 of the arms' packet, which is the packet's sequence number;
  the left took the counter for the update. Now in byte 16 (the frame's time in ms in byte 15);
  the arms' link version 10 (both arms must run 0.7.2).
- The right touch bar: its controller (AW93203) did not start its own firmware (no start signal,
  its version read back as garbage), so the bar never gave a touch. glyphOS now writes that
  firmware into the controller again at start, the way Awinic's driver does (its update protocol,
  else straight into its flash), and only when the controller does not start: the left arm's,
  which works, is never touched. Awinic's driver and the controller's firmware image in
  firmware/src/aw9320x/ (from the open G1 firmware; keep the repository private).
- App and glasses must run the same version: when an arm runs another one (or the arms differ),
  the app says so on top of its home ("Update needed", with the versions) and Juno says it on the
  lenses once, as a warning.
- Juno in the manner of J.A.R.V.I.S.: "Ciao Juno", "Ehi, ciao Juno", "come va" answered at once with
  "Buongiorno, signore. Come posso aiutarla?" (it said "Ciao, capisco, è un saluto informale": more
  greeting words before the name were not taken as a greeting). The model is told the same: a
  courteous, efficient butler who calls the user "signore" and never comments on how he said things.
- One debug button: the one by Settings copies everything (the app's log and trace, the session
  before, the native crash, versions, the touch bars at a glance, and both arms' own logs, 12 KB
  each, with a time limit). The Log section and the arm-log buttons in Settings are gone.

## 0.7.1 (2026-12-10)

- The update as one device: one bar and one percent, the same on both lenses (the right arm's
  figure for both, the slower arm's), "RIAVVIO" when both have it all; ota.sh shows the same single
  bar ("glasses"). Both arms are sent the build at the same pace and restart together.

## 0.7.0 (2026-12-10)

- In the case, charging: the screen off and kept off. It only went off on the Dashboard, and then
  anything turned it on again (Juno's panel, an app, a message), running the battery down while
  charging. Out of the case: as usual.

## 0.6.9 (2026-12-10)

- The right touch bar: its arm never logged a finger. Touches weaker than the threshold were thrown
  away as noise (the right bar may give a weaker signal): the right arm's threshold is lower, and
  what is turned away is logged with its strength; the first events and the interrupts counted,
  and with every head up and down, the bar's interrupts, signal and line (the debug log shows them).
- Stocks: the price big, top left, the five days drawn small under it, and on the right, labelled,
  today's change, the day's range, the 52 weeks', the volume. The company's page: its name once,
  sector and exchange, and five lines of who it is in the smaller font.
- The crashes: the native side notes where it is (Whisper, the model), kept across a close, and the
  debug log says which step the last run ended in; Juno's log lines saved at once, and whether it
  answered itself or asked the model.

## 0.6.8 (2026-12-10)

- The glasses' pages, again with a way back: either bar, a tap the next page, a double tap the one
  before (round); the left bar held opens what the page is for (the app; on Status the quick
  setting; on the Dashboard, Juno). In an app, taps and double taps are its own again (News: a
  double tap opens the article); the left bar held leaves it, back to its page.
- No Juno app on the glasses (Juno is over everything); the Navigator has no page of its own:
  Juno opens it ("portami a…"), or the phone. Juno's page stays in the phone app.
- News: the article with its title on top (big on the first page, small after) and the text under
  it in the smaller reading font, five lines a page.
- The debug log: the arms' numbers asked again at that moment, and each arm's own log.

## 0.6.7 (2026-12-10)

- The glasses on their own, without Juno: after the Dashboard and Status, a page for each app
  again. Either bar: a tap the next page (round), a double tap opens the app on its page (on
  Status, the next quick setting; the left bar held opens it). In an app: a tap is the app's
  (forward), a double tap leaves it, back to its page ("DOUBLE TAP LEAVE" on every app).
- The head down with Juno's panel up: the screen stays, on both lenses (the left went off).

## 0.6.6 (2026-12-10)

- The app's lens shows both arms' batteries in its top bar, as the lenses do (only the left's was
  there).
- Settings and the other pages: their header covers the status bar too (the page showed above it
  as it scrolled).
- Arrows on the lenses: "Impostazioni > Intelligenza > Chi ascolta" (→ is not in the glasses'
  fonts and was dropped).
- On the phone, Gemma 3 4B only (Qwen and Llama gave poor answers), or another by name; a saved
  Qwen or Llama becomes Gemma.
- "Mi metti il ticker di Apple in notifiche", "il meteo nel riquadro del calendario": one widget
  in another's place, said shorter.

## 0.6.5 (2026-12-10)

- The left lens on "RIAVVIO 100%" again after the update had been installed: the right arm echoed
  back the left's last "100%" and the left took it for its own. An arm's own share is shown only
  while it is really being updated.

## 0.6.4 (2026-12-10)

- ota.sh sends to both arms at the same pace (one ahead by more than 1% waits for the other), so
  both lenses show the same numbers and both arms finish, and restart, together.
- The update screen stuck on "RIAVVIO 100%": an arm that had received the build but whose restart
  did not come kept telling the other "updating, 100%" for ever. Now that ends with its update.
- ota.sh checks, after the restart, that each arm really runs the new build; one that did not
  restart is restarted again. "Nothing to do" when both already have it.

## 0.6.3 (2026-12-10)

- The update on the lenses: one bar for the whole, and a bar for each arm (L, R) with its
  percent; both lenses show the same numbers (the right arm's: its own and the left's as it has
  them), not each its own. ota.sh restarts both arms at the same moment.
- The app's splash: a finger dragged on it moves nothing (the page under it showed its scroll bar).
- The weather on a day: "che tempo fa Roma lunedì prossimo" (the day's words, accents included,
  are no longer taken for the city; "prossimo" on that same weekday is next week's).
- The Dashboard, one widget in another's place: "metti la borsa di Apple al posto delle notifiche"
  (the chart of Apple there, in its place and size).
- A debug button by Settings on the home page: the whole log copied, to paste; the log says what
  Juno was asked and what it answered.

## 0.6.2 (2026-12-10)

- Juno translates and writes down, in its panel: «traduci» (what is said, dim, in its language
  above; below, in yours; what you say goes into theirs), «trascrivi» (all it hears, then saved in
  Notes as "Trascrizione del 10 dicembre 2026 alle ore 10:15"). A tap ends it. The Translate and
  Transcribe apps are gone.
- Lists, tables, a recipe: in the panel, as lines (the Juno app no longer opens over what is on
  show). The panel's words smaller (Inter 15): five lines, more on each.
- The app closed or crashed: the glasses take Juno's panel away after 7 s (the app says it again
  every 2 s while it is up; "Ti ascolto" stayed).
- Juno getting ready: always a countdown ("pronto tra circa 12 s"), a new one if it takes longer
  than the last time, never counting up.
- "Ehi Juno, come va?", "come va?", "tutto bene?": answered at once.
- A crash leaves a note (what the app was doing): in the debug file at the next start.

## 0.6.1 (2026-12-10)

- Juno's sign at the top right of the panel: listening, the ring opens sideways into the voice's
  bar (bars that follow the voice, dashes in silence) and closes back into the ring when the words
  are sent; thinking, its bars rise one after the other (the three dots are gone).
- No app answering (closed, the phone away; the phone alone is not enough, iOS keeps it connected
  for the notifications): Juno's sign crossed out in the top bar, by the phone's. Held all the
  same, Juno opens on the glasses by itself, listening, its bars moving with the voice the
  microphone hears; let go, it says the app is needed (open, then the phone can be locked).
  The app tells the glasses it is there every 20 s.
- Juno with the phone locked: Whisper on the CPU when the app is in the background (iOS refuses
  the GPU there: "unable to compute the prediction"), back on the GPU on screen.
- Juno says it is getting ready, not Whisper ("Mi sto preparando sul telefono: pronto tra circa
  30 s"; "Sono pronto: tenga premuto e mi parli").
- ota.sh: an image already in an arm's second slot (a try that stopped half way) is not sent
  again ("no free slot"), only marked.

## 0.6.0 (2026-12-10)

- What you say, on the panel as you say it, all of it: the panel grows with the words (four
  lines, the newest at the bottom). The live text goes by windows of at most 8 s, the words of
  the ones before kept, so it stays quick on a long sentence.
- The panel's top row: "JUNO", its sign, what it does, and the voice's bars always at the right;
  more room above the sign.
- No phone (the app closed, the phone away): Juno's sign crossed out at the top of the lenses.
- The weather in a city: "Como" is Como, not the Comoros (a town, in the user's country first);
  "che tempo fa Roma" without "a" finds Roma (it answered for Milano).
- Whisper loading longer than the last time: the seconds it has been at it, counting up, not a
  still "ancora qualche secondo".

## 0.5.9 (2026-12-10)

- Juno's sign after "JUNO", bigger (a 24 px ring, three bars in it, thin and clear); silent,
  three dashes; thinking, the bars rise one after the other.
- The app started again (after a crash): Juno's panel and the microphone reset on the glasses
  ("Ti ascolto" stayed on the lenses, the bars still).
- "Whisper è pronto" only when Juno had asked to wait for it, not at every start.
- Juno never says to hold a bar to restart the glasses (holding the left one goes back); stuck:
  close and open the app again.
- The debug file: the session before (after a crash, what led to it), Juno's states with the
  memory iOS still lets the app take, how long the live text takes.

## 0.5.8 (2026-12-10)

- Juno says what it is doing at three levels: INFO (Whisper loading, the countdown), WARNING /
  ATTENZIONE (no sound, too short, no words), ERROR (something broken), each its own label and
  ring on the panel.
- Juno's sign: a lens with three bars of sound in it, in the app (instead of the four-point
  star) and on the panel before "JUNO", alive: the bars follow the voice while listening, a wave
  runs through them while thinking, the ring blinks on an error.
- "Sto pensando" instead of "Ci penso"; "la sento", never "la percepisco".
- Its name as Whisper writes it (Giuno, Giugno, Iuno) is Juno; "Ciao Juno, apri Borsa" opens
  Borsa (the greeting before a request no longer hid it).
- The app closing on longer sentences: less memory (the model's context without Gemma's window
  layers in full) and the live text from the last 6 s only, not the whole sentence every second.

## 0.5.7 (2026-12-10)

- Juno faster with the model on the phone: the start of the last question kept in the model's
  context (its instructions, the tools; the whole prompt again after a tool's result) and read
  only once, not at each answer; the date in the instructions to the day, the time at the end;
  answers 240 tokens at most.
- Juno goes on with the app in the background or the phone locked: a background task, and the
  model on the CPU when iOS refuses Metal there ("the model stopped" before).
- The log says where the time goes: how long Whisper took, the web, the model, and how much it
  was asked.

## 0.5.6 (2026-12-10)

- The microphone, found with the debug log: a 9 s hold reached the phone as 3 pieces of 20 ms,
  one every two seconds or so, none lost. While Juno's bars move, the screen's thread (priority
  6) drew frame after frame without ever stopping, and the microphone's threads (7 and 8) got
  the processor only now and then. They now run above it (4 and 5), and the screen's thread
  rests 2 ms at least between frames.

## 0.5.5 (2026-12-10)

- The voice late by seconds: the app drew its whole page again (and translated it) after each
  message from the glasses, the microphone's 50 pieces a second too; it fell behind, Juno heard
  the voice after it had stopped listening (0.1-0.2 s of a sentence, 0% lost, the bars still for
  3 s). Now the pieces go straight to Juno and the page is drawn a few times a second at most.
- Juno's page: "Debug: send the log", a text file with the glasses' details, Whisper, the log and
  a trace of every message and how late it was dealt with, the microphone's pieces too.
- Juno's bars: a flat line in silence, rising only with the voice.
- Whisper made ready as part of its download (one wait, "Getting Whisper ready…"), going on with
  the app in the background, and tried again by itself if its loading was cut short.

## 0.5.4 (2026-12-10)

- The microphone, for real: with the app open, the right arm sent the phone its lens (L2_VIEW) at
  every resend to the other arm, every 12 ms, up to 40 times for each change; Juno's panel moving
  changes it many times a second, Bluetooth filled, and the voice's pieces waited behind it until
  they were dropped (0.1 s of a 3 s sentence; the bars still for the first seconds). Now once for
  each new state, and while the microphone streams a few times a second at most.
- Whisper stays downloaded across installs: its folder kept as a path inside Application Support
  (the app's folder changes name at every install from Xcode), and found again if it was saved
  the old way.
- Juno page: "Play the last audio" and "Share" full width, the audio's details under them.

## 0.5.3 (2026-12-10)

- The microphone after many presses: the PDM driver could keep a block at each stop, the eight
  ran out, and holding the bar gave 0.1 s of sound and then nothing ("arrivati solo 0,1
  secondi"), until the glasses restarted. Its blocks are made anew at every start.
- Juno's panel: all of the message, always, four lines a page; tap for the next page, double tap
  for the one before. The lines were sent run together (a line break was dropped: "28 s.Gli").

## 0.5.2 (2026-12-10)

- Whisper loaded once: Settings asking, Juno listening and the end of the download each started a
  load of their own, two copies of the model at once ran the phone out of memory, iOS closed the
  app and it started over ("si sta preparando" for ever). Now they all wait for the one load.
- More memory for the app (the increased-memory-limit entitlement, added by
  `scripts/companion.sh`): Whisper and Gemma in it together.
- The wait for Whisper is a countdown, from how long its last load took: "pronto tra circa 30 s",
  on the lenses (counting down each second, until Juno says it is ready) and in Settings.
- Settings: the Whisper box is never hidden while it loads, and its text is written only when it
  changes (it came and went).
- Accents on the glasses: è, à, ì, ò, ù, é, ñ, ü, ç, ß, « », ¿ ¡ and ° (Latin-1) in every font,
  the shell's and the apps'; "quando è" is no longer "quando e". Text is sent one byte a letter,
  and the glasses read UTF-8 for those letters too (the phone's notifications).
- Juno's words in a smaller reading font (Inter 17): four lines a page, about thirty letters
  more on each, on the panel over every app and in the Juno app.

## 0.5.1 (2026-12-10)

- Whisper is loaded on the phone's GPU: ready in seconds (on the Neural Engine its first load had
  the model compiled for it first, which could last many minutes and never seemed to end). While
  it loads Juno says for how long it has been, and when it is ready Juno says so on the glasses
  ("Whisper è pronto: tenga premuto e mi parli"); Settings shows the seconds.
- Juno keeps the time: the Timer app is gone. "Timer di 5 minuti", "quanto manca?", "ferma il
  timer": the countdown at the top of every screen, and when it rings Juno says so on the lenses
  ("Tempo scaduto (5 min)"), the badge blinking for 30 s. "Timer" with no length: Juno asks how
  long. "Cosa sai fare?" lists it.

## 0.5.0 (2026-12-10)

- Versions: MAJOR.MINOR.PATCH, one digit each (0.4.9 → 0.5.0, 0.9.9 → 1.0.0); 0.4.10-0.4.16 were
  a mistake, this is the version after 0.4.9. `scripts/version.sh patch` goes on from here.
- Juno says at once, on the press, when it cannot hear: Whisper not downloaded (and where to
  download it), or still being prepared on the phone (the first time, a minute or two).
- Whisper's download no longer stops at 100%: it ends when the files are there, and Whisper is
  prepared in the background (Settings says so, and when it is ready); the app prepares it at
  start too. Juno waits for it up to 60 s; what is shown while listening only once it is ready.
- The last syllable: the microphone closes 0.8 s after letting go (0.5).
- The Juno page: the last audio's length and loss kept up to date by themselves, and Share: the
  audio as a WAV file (AirDrop, Messages, Files), to send and look into.

## 0.4.16 (2026-12-09)

- Both splashes, the app's and the glasses', the same way round: first the glasses drawn along
  their lines (each lens round as a pen would go, the bridge, the arms, a line of light in each
  lens), then the wordmark under them, unfolding and lit; then the splash closes.

## 0.4.15 (2026-12-09)

- The glasses' boot splash is the phone app's: the wordmark unfolds and is lit, is drawn together
  into its middle, and the glasses are drawn where it was (the left lens, the right one, the
  bridge and the arms, a line of light in each lens), the version under them; then it folds away.

## 0.4.14 (2026-12-09)

- The mark and the splashes as they were before 0.4.11: the app's icon and launch screen, the
  app's splash and header (the wordmark folding into the glasses), the glasses' boot splash (the
  name, the light, the hairline, the version). The lens mark tried in 0.4.11-0.4.13 is gone.

## 0.4.13 (2026-12-09)

- The boot splash, again: the lens opens, lines are written in it (a cursor blinking); the name
  comes out of the lens to its place, a light runs across it, the hairline and the version under
  it; then the name goes back into the lens and the lens closes (3.2 s).

## 0.4.12 (2026-12-09)

- The boot splash goes left to right, one thing after another: the lens drawn in from its left,
  the three lines written in it, the cursor, its arm, then the name written in from its left, the
  light across it, the hairline and the version (2.3 s; then it folds away as before). In the
  app's splash the arm comes after the lines too.

## 0.4.11 (2026-12-09)

- A new mark, everywhere: a lens and its arm, three lines written in it, a cursor (glyphOS: words
  on the glasses). The app's icon and its launch screen, the app's splash (the wordmark folds into
  the mark: the lens drawn, its arm, the lines written one after the other, the cursor blinking)
  and its header; the glasses' boot splash (the mark left of the name: the lens opens from its
  middle, the arm, the lines written, the cursor blinks, then the name as before); the README.
  The sources: docs/media/logo.svg, mark.svg.

## 0.4.10 (2026-12-09)

- Apple's speech recognizer removed from the app: Whisper, on the phone, is the only one that
  listens (Juno, Transcribe, Translate). Not downloaded yet, they say where to download it.

## 0.4.9 (2026-12-09)

- glyphOS's own speech recognition: Whisper large-v3-turbo (OpenAI's, compressed to 632 MB by
  Argmax) on the iPhone itself, through WhisperKit (Swift package, Core ML, the Neural Engine).
  Settings → Intelligence → Who listens: Download, once, on Wi-Fi; then Juno, Transcribe and
  Translate hear with it, offline, in every language, the language found by itself (Juno: the one
  chosen in Settings first, any if no words). Apple's speech recognizer is gone: not downloaded
  yet, Juno, Transcribe and Translate say where to download Whisper, in your language, and the
  microphone's help says it too.

## 0.4.8 (2026-12-09)

- Juno in every language the app offers (Settings → Language: Italian, English, Spanish, French,
  German, Portuguese): it listens and recognizes in the one chosen (the phone's recognizer for that
  language, its hints in that language only, so Italian words no longer pull French or German
  speech toward them), and when it finds no words there it tries every language. It answers in the
  chosen one, and all its own words are in it too: greetings and "can you hear me?", "go back
  home", "remember that…", "what do you know about me?", the microphone's help, where listening
  stopped, the glasses' report and its table.
- The lenses write ß, æ, œ, ø and „…“ ¿ ¡ as the font can (ss, ae, oe, o, "…"): German no longer
  loses letters ("Das weiß ich" was "Das wei ich").

## 0.4.7 (2026-12-09)

- Juno back to how it listened when it worked: your language only, every way the phone has (the
  six languages tried at once for each sentence, and iOS 26's model run again on every answer,
  left it with nothing). Transcribe and Translate keep every language. It never waits more than
  20 s on the phone's recognizer, and it says where it stopped: no sound from the glasses, too
  little sound, or sound with no words found (with the seconds received).
- After an update, at the first start: "SOFTWARE UPDATE · GLYPHOS v0.4.7 · INSTALLED", in your
  language, a full bar, for 3 s, once (the version that last ran is kept with the settings).
- Weather: a tap changes the page at once (no slide, which sent both pages and took 0.3 s more);
  every tap is told 50 ms sooner (a double tap is two taps within 250 ms, was 300).
- Juno's answers in the Juno app: the whole message first, three lines a page, then the table or
  the chart; a table or a list no longer runs into the hints at the bottom (a row less when it
  has a title; the glasses' report has none: four rows a page, fifteen rows).
- Translated, all of it: the weather in the Dashboard's strip and in your own weather widgets
  ("Clear" → "Sereno", "LOW/HIGH" → "MIN/MAX"), the strip's own label in the app ("Bottom strip"),
  the model's state, the notifications, the head-up setting, the languages' names, the models'
  descriptions, the Juno page: in Italian, Spanish, French, German and Portuguese.
- `scripts/ota.sh` no longer speaks of Even's firmware: no glasses found, it looks again, longer,
  then says to close the glyphOS app on the phone (an arm busy with it may not show up).

## 0.4.6 (2026-12-09)

- Versions are small numbers now: MAJOR.MINOR.PATCH, each counting by one (0.45.0 was renamed
  0.4.5; this is 0.4.6, the next fix 0.4.7: `scripts/version.sh patch`).
- Juno heard nothing (0.4.5): the glasses asked the phone for a quicker Bluetooth connection from
  the thread that handles the phone's messages, while the microphone's sound waited for the same
  radio; it is asked again from the microphone's own thread, as in 0.43.
- The phone's answering model (Gemma 3, …) not downloaded: Juno says so, in your language, with
  where to download it (Settings → Intelligence), and "funziona tutto?" lists it; it no longer just
  seems not to understand.

## 0.4.5 (2026-12-09, was 0.45.0)

- One version for everything: the glasses' firmware and the phone app are glyphOS 0.45.0 together
  (no more "OS 0.44 · App 0.38"). It lives in `shell/version.h`; `scripts/version.sh` sets it
  everywhere it is written (the app's and the runtime's package.json, the iOS project's version
  and build number, Android's) and bumps it (`patch`, `minor`, `major`). The app shows one
  number, and the glasses' too only when it differs (an update to do).
- Every language glyphOS speaks, everywhere it listens: Juno tries Italian, English, French,
  Spanish, German and Portuguese (yours first, then the last one heard), Transcribe and Translate
  too (Automatic is the default again); the surest is kept, and now it also has to read as that
  language (NaturalLanguage on the phone): Italian heard by the English recognizer comes out as
  English-sounding nonsense, which no longer wins. Then iOS 26's model writes it again.
- Checked: firmware build, the simulator's 27 home checks, paging (120 taps, no black frame),
  the link tests, 8200 expressions and 600 scenes against the golden renderer, the type check,
  and a Juno round trip with fake glasses (hold, sound, let go: the microphone closed once,
  every word recognized in every language, the answer on the panel).

## 0.44.0 + companion 0.38.0 (2026-12-09)

- The end of what you say is no longer cut ("il meteo di lunedì a Como" → "…lunedì"): the sound
  still waiting for Bluetooth when the microphone closed was thrown away. What was recorded while
  listening is always sent now; the microphone closes 0.5 s after letting go, and Juno waits for
  the last pieces (0.45 s of quiet, 3.5 s at most).
- Juno understands Italian and English (your language and English; English and Italian if yours is
  English): both are tried, the surer kept. Then the words again with iOS 26's own speech model
  (SpeechTranscriber, on the phone, far better than the old recognizer), in the language found;
  its model is fetched the first time a language is used.
- "Tutto apposto?", "stato degli occhiali", "glasses info": a full report, in words and as a table
  of both arms: version, battery, display and its ID, touch bar and touches, gestures, motion
  sensor, frame time, frames, free memory, time on, messages, the phone's Bluetooth interval, the
  lenses' sync and round trip, the microphone and the sound it lost, the screen, the touch chip;
  and the app. The glasses send those numbers (DIAG, after the version).
- Italian as a person writes it: no "Le," to start an answer, "la sento" (not "Le sento"), "gli
  occhiali" (not "i glasses"); the model is told so too.

## 0.43.0 + companion 0.37.0 (2026-12-09)

- Juno's audio arrives whole: the right arm threw a piece of the microphone away (20 ms) every
  time Bluetooth's buffers were busy, so the phone got speech full of holes and recognized a word
  here and there ("ciao Juno come va" → "ciao"). Each piece now waits for room (up to 1 s; the
  capture goes on meanwhile); while the microphone is on the glasses ask the phone for a 15 ms
  connection interval. What is still lost becomes silence, so the words keep their timing.
- The Juno page plays back the last audio as it reached the phone, with how much was lost on
  the way; "il microfono non mi sente" says it too.
- iPhone recognition: few words for that much audio (the phone's model stopping at the first
  pause): Apple's servers are asked too, the longer kept. What is heard while listening is one
  quick try, and the final recognition waits for it instead of running alongside.
- "Torna alla home", "chiudi l'app": back to the Dashboard. Every app says "HOLD HOME" at the
  bottom (the left bar held).
- Weather opens at once with what it has (brought up to date behind), the bars grow only when it
  opens; double tap goes back a page.
- Juno answers sooner: it waits 0.3 s at most for the glasses' state, opens an app 0.7 s after
  saying so (2.5).
- The words said before the long press are kept: a finger on either bar starts the microphone
  recording (nothing sent); held into Juno, that goes first, so "ciao Juno…" said while pressing
  is no longer cut to "…mi senti". A tap throws it away. The host hears "listening" before the
  first piece of sound.
- Transcribe and Translate stopped after a sentence: Juno's 30 s safety turned off a microphone
  they had turned on (it ends with any word from the phone now), and every piece was recognized
  at once, which piled up on the phone. One at a time now, what came meanwhile together; a
  recognition that never answers gives up after 12 s.
- Transcribe hears your language unless you choose Automatic (English won too often); in
  Automatic your language comes first, and a result with no confidence is not taken for unsure.
- "Ciao Juno" no longer opens the Juno app: Juno is not an app it opens.
- "Ciao Juno", "mi senti?", "ci sei?": answered at once, in good Italian ("Sì, la sento bene. Mi
  dica pure."), not by the model. Cutting the question at the end of an answer took only its
  last words ("Sì, Le sento. Come"): the whole question goes now. "La sento", not "Le sento".

## 0.41.0 + companion 0.36.0 (2026-12-09)

- Juno's microphone no longer cuts the start or the end of what you say. Holding the left bar,
  the glasses turned the microphone off the moment you let go, and a release within 0.7 s of
  "TI ASCOLTO" put Juno in hands-free mode with the microphone off: only the first word ("fammi")
  arrived. Now the glasses leave the microphone on when you let go (off by themselves after 30 s
  at most) and the phone turns it off 0.25 s after the last words; hands free only for a press
  shorter than 0.3 s.
- Juno knows where it runs: before a model answers it is told it is your agent in the glyphOS
  app on your phone running your G1, the versions of the app and of glyphOS, each arm as it is
  now (connected, version, battery, touch bar, display), the phone and its system, who listens
  and who answers, the apps, the date and the place, what you asked it to remember and what you
  asked before on the subject. Questions about glyphOS, the glasses, the microphone or the app
  are not searched on the web (no more advice for Windows' privacy settings).
- "Il microfono non mi sente", "come mai capisci male": a glyphOS answer, as a list of what to do.
- "Ricordati che…" keeps a fact about you, in every answer from then on; "cosa sai di me?" lists them.
- The memory is not forgotten after 30 days any more: the more you use Juno, the more it knows
  (past 20,000 exchanges the oldest go; what you asked it to remember never does).

## 0.40.0 + companion 0.35.0 (2026-12-09)

- Juno writes what it hears while it listens: the audio so far recognized again every second,
  in its panel (and in the Juno app); then what it heard stays on show while it thinks. Not
  understood, it says what it heard ("Ho sentito «…», ma non ho capito: può ripetere?") instead of
  always "Non ho capito bene", so a word misheard shows. Hands free, it waits 1.8 s of quiet (1.4).
- The two pages slide the way the marks under them move: to Status from the right, back to the
  Dashboard from the left (the second tap slid one way and the marks went the other).

## 0.39.0 + companion 0.34.0 (2026-12-09)

- Two pages on the glasses, the Dashboard and Status: the apps open by Juno ("apri il meteo",
  "trascrivi", "aprimi il meteo di Roma per sabato") or from the phone; out of an app (the left bar
  held), the Dashboard.
- Juno draws its answers: ordered lists (never a row of commas), tables, bars, a line, rings with
  their values (runtime/src/visual.ts). On the glasses the Juno app shows them (it comes on show
  for an answer that has one), on the phone the chat and the memory. The weather's next days as a
  table, the news and the notifications as lists, a company's five days as a line, the glasses'
  batteries as rings, the problems found as a list, "come va la borsa?" as a table; a model's
  numbered lines or Markdown table become a list or a table.
- Juno's memory: every question and answer (and what it drew), with the time and tags, kept 30
  days and then forgotten by itself; searchable on the phone (words, tags) and by Juno ("cosa le
  avevo chiesto su Nvidia?").
- Apps add what Juno can do (api.ts `juno`: what it does, how to ask, its own commands): "cosa sai
  fare?" lists Juno's own and every app's; an app's `handle` answers before Juno (Stocks: "come va
  la borsa"). A new app with `juno` extends Juno as soon as it is loaded.

## 0.38.0 + companion 0.33.0 (2026-12-09)

- One bar does it all: the left bar held does what the page is for (the Dashboard: Juno; an app's
  page: the app; Status: the quick setting chosen); in an app, back. The app pages say "hold to
  open". (A tap on the left bar turned to the next page, and holding went home: no app opened.)
- Juno opens everything: "aprimi il meteo di Roma per sabato" opens Weather on that city and that
  day (the Weather app keeps another city until it is opened again without one); "trascrivi",
  "traduci", "settami un timer di 7 minuti", "portami a…".

## companion 0.32.0 (2026-12-09; glasses unchanged, 0.37.0)

- Juno does nothing that leaves the glasses without a yes: a mail is drafted and then asked
  ("La apro in Mail?"), opened only on "sì". The model can no longer change anything by itself:
  its tools only read (the web, a page, the weather, the notes, a company, the news); the
  watchlist, the feeds, the Dashboard, a mail are Juno's own commands, said in words. A reminder,
  an event, an app opened only when the words ask for exactly that.
- Questions are answered from the web first: a search and the first two pages read, given to the
  model as the facts (a small model on the phone rarely calls its tools). A place ("cosa fanno da
  mangiare da AJY a Milano"): found on the phone's maps first, then its name searched (with "menu"
  when the food is asked), then answered from what was read.
- An Italian answer with names in it ("Da AJY Ramen a Milano…") is no longer taken for
  Portuguese and dropped.

## 0.37.0 + companion 0.31.0 (2026-12-09)

- Juno is also an app again on the glasses (a tap: talk; the conversation stays on show; the panel
  keeps away while it is open), and the left bar held on the Dashboard calls it too.
- Juno, in Italian, uses "Lei". "test" → "Sì, funziono! Che test vuole fare…". "Funziona tutto?",
  "ci sono problemi?": a check of the glasses and the app (each arm, its version against the app's,
  batteries, touch bars, displays, speech and the model), what is wrong and how to fix it.
- A tool call a small model writes as text ("web_search {"query": …}") is made, and the model
  asked again with the result; never shown as the answer.
- Translate and Transcribe: what they hear, set in their page (a language, or automatic); automatic
  chooses among Italian, English, French, Spanish and German (French was heard as English). On the
  iPhone one quick try per language, the likeliest favoured, every way for it if it heard nothing.
- Status: the quick setting lit on both lenses alike (the right one kept the last one chosen).
- Leaving an app put on show from the phone: the left bar held, always; a let-go lost on the way
  no longer leaves Juno listening (the next tap ends it).
- The touch bar, not there at boot, is asked again every 15 s; the phone shows each arm's touch bar
  (Settings → Glasses).
- Lighter app pages (the tile only outlined); the Dashboard's strip without the English "NEXT".
- README: the OS in English and in Italian, the update to 0.37, "working on my G1", the roadmap.

## 0.36.0 + companion 0.30.0 (2026-12-09)

- **Juno**, glyphOS's assistant, is no longer an app: the right bar held anywhere (the Dashboard,
  a page, an app) and it listens; it answers in a panel along the bottom of the lenses, drawn by
  both arms from one message (L2_JUNO 0x0D: listening with the voice's bars, thinking, the answer
  in pages; a tap the next page, a double tap away; gone by itself once read). On the phone its
  own page (write to it; a drafted mail's "Open in Mail").
- Juno runs glyphOS (runtime/src/skills.ts): the Stocks watchlist ("aggiungi Apple alla borsa",
  "togli Eni"), a company ("quanto vale Nvidia", "parlami dell'azienda Ferrari": price, ranges,
  who it is), the News feeds (a paper, an address, a topic; "notizie su Formula 1"), the
  Dashboard's widgets and strip ("metti il grafico di Nvidia nella home"), the weather's city,
  a mail drafted, the web; the same as tools for the model. Settings it changes are kept and
  shown at once (config.ts updateConfig).
- Gestures: the long press is never an app's. Right: Juno. Left: back (an app to its page, the
  pages to the Dashboard). An app's page opens with a tap of the right bar; Status: tap the next
  quick setting, double tap opens it. News: double tap opens the article; Translate and
  Transcribe listen with a tap.
- Stocks: drawn at once with the prices already fetched (shared with the Dashboard, one request
  per symbol every 30 s), redrawn only when something changed; a third page, the company (day
  and 52-week range, volume, sector, exchange, two lines from Wikipedia in your language).
- Lighter drawing everywhere: the letters stay on the glasses from page to page (they were sent
  again at each one), the session no longer keeps a copy of the glasses nor a log of every
  message, slides take 300 ms.
- README: Juno, the new gestures, a video of the OS (docs/media).

## companion 0.29.0 (2026-12-09; glasses unchanged, 0.35.0)

- Navigator: saved places. Chips under the search (a tap: there; held: remove) and "Save place"
  (Home, Work, Gym or any name) for the place chosen or where you are. The assistant knows them:
  "portami a casa"; a "casa" not saved yet is said so (it was looked up as a town).
- Navigator: the start waits for a precise fix (80 m) up to 10 s, not the phone's first guess from
  cell towers; the ways are found once the GPS answers (they stayed on "Waiting for the GPS");
  "arriving", "ways", "Fastest", "via" translated.
- Assistant: speech on the iPhone tries every way before "I heard nothing": the on-device model,
  Apple's servers, the same without hints and punctuation, then iOS 26's SpeechTranscriber
  (downloads the language once). When all fail the glasses say why ("Voce non riconosciuta: ...").

## 0.35.0 + companion 0.28.0 (2026-12-09)

- In an app both bars are the app's: a tap on the left bar turns Weather's pages too (it left the
  app). Out of an app: the left bar held 3 s, back to its page; on the pages, held 3 s, the
  Dashboard. README: the touch bars' table.

## 0.34.0 + companion 0.27.0 (2026-12-09)

- Updating: "GLYPHOS v0.34.0" (the version coming in, from its image's header: builds now carry
  their version there), one bar for both arms, and under it "L 45%   R 38%".
- Assistant: held on either bar it listens (the left bar's hold did nothing in an app); let go of
  that same bar and it answers.

## 0.33.0 + companion 0.26.0 (2026-12-09)

- The apps as pages: after the Dashboard and Status, a page for each app with its icon, its name
  and a glance (the weather now, the latest headline, the stocks, the notifications); hold it
  (either bar) to open the app. Tap / double tap (either bar) move through the pages; in an app
  the right bar is the app's and the left bar goes back to its page. The left bar held long no
  longer goes home; the right one held 3 s is the assistant.
- Going back to the pages gives the app's memory back (Home needs the most): leaving an app for
  Home could run out of it.
- README: the pages, the touch bars, what comes with glyphOS now.

## 0.32.0 + companion 0.25.0 (2026-12-09)

- No more carousel: the apps are pages after the Dashboard and Status. The left bar turns the
  pages (tap: the next, double tap: the one before); the right bar is the page's own (an app's
  tap, double tap and hold, now free for the apps). Left held 3 s: the Dashboard; right held 3 s:
  the assistant.
- Status has the quick settings that were in the carousel: brightness, head-up, turn off (right
  bar: tap the next, hold opens it).
- News: right bar tap / double tap move through the headlines (and on to the next or previous
  feed), hold opens the article and closes it; in the article, tap and double tap turn its pages.
  Only the headlines on show are translated, the article when you open it, a paragraph at a time;
  "Translating" (and "Loading the article") shows while the model works.

## 0.31.0 + companion 0.24.0 (2026-12-09)

- Assistant: holding the bar to speak for more than 3 s (either bar) keeps it listening; it went
  back to the Dashboard. Out of an app that listens: a double tap (the carousel).
- The bars while you speak follow your voice (in decibels, up at once and down gently); they
  hardly moved before.

## 0.30.0 + companion 0.23.0 (2026-12-09)

- The two lenses change together, always: a new screen (an app's frame, the carousel, the
  brightness scale) appears on both at the same moment; until then each keeps the picture it has
  (the right lens showed it first, the left one a moment later).
- Brightness: both panels change level at the same moment; the setting is saved a moment later
  (erasing flash stalled the right lens while stepping).
- Dashboard: the next event's label is just when it is ("DOMANI  TUTTO IL GIORNO"), cut to its
  box; the language goes to the glasses again every minute, and to the app's own preview.

## 0.29.0 + companion 0.22.0 (2026-12-09)

- The two lenses together in the apps too: the left arm keeps a new frame back until the right arm
  shows it, and both put it on show at the same moment (it ran ahead before); the phone forgets an
  image one screen later, so the frame kept on show still has all of its.
- Updating: the same screen on both lenses: glyphOS, then each arm (left, right) with its
  percentage and its bar, and "restarting" when it is done.
- News: every headline and the article translated (what the model left out, again one by one;
  the article paragraph by paragraph, from the top).

## 0.28.0 + companion 0.21.0 (2026-12-09)

- Assistant: "leggi le mie note" lists them and asks which ("la seconda", a title, "sì": the first);
  one note is read at once; "sì"/"no" understood; it no longer ends with offers ("Vuoi…?").
- Updating: scripts/ota.sh sends to both arms at once; both lenses show "glyphOS, updating" and
  one percentage, and both restart together (--one-by-one: as before).
- The two lenses in step: the right arm starts every change a moment ahead (the link's measured
  time there and back), and the left one starts it at that same moment.
- Apps turn pages as the glasses' own pages do: the page on show slides out as the next slides in
  (Weather, News, Stocks, Notes, Notifications, the assistant's answers).
- News: headlines in your language; the article itself to read (not just a link), translated too.
- Stocks: three rows and hints; redrawn only when a price changes.
- Navigator, head up: the scale follows the speed (walking close up, ~2 km at 130 km/h), more
  streets drawn, the main roads further out when fast.

## 0.27.0 + companion 0.20.0 (2026-12-09)

- Both lenses always in the same language: the right arm tells the left one (over the arms' link).
- After a restart, an app the left lens does not know yet shows as "opening", not as "Brightness".
- Status: the label of the last log lines no longer runs into them in longer languages.
- The assistant's errors in your language; the Assistant page says which app version answers.
- scripts/companion.sh installs the app on the iPhone plugged in (no more old app left on it);
  `scripts/companion.sh xcode` opens Xcode as before.

## 0.26.0 + companion 0.19.0 (2026-12-09)

- The glasses in your language: the app's language (Settings → Language) goes to the glasses
  (link v2 LANG, kept across restarts): the Dashboard, the status page, the carousel, the
  brightness and head-up screens, the dates, the weather words, the update screen; the apps'
  names and every word the apps write. The app's own pages: the apps' names translated too.
- The time without the app: the right arm reads the iPhone's clock (Current Time Service, over
  the pairing used for notifications). Never 00:00: with no time yet, "--:--" and what to do.
- Top bar: both arms' batteries (L and R); a crossed-out phone when none is connected.
- Updating: both lenses show the update of either arm ("left arm", "right arm"), then
  "restarting", instead of pages and the carousel flickering.
- Navigator: places and addresses from Apple Maps on the iPhone (quick, house numbers, shops,
  stations); the app's map lighter to draw, with metro and train stations, restaurants, bars,
  shops; a tap on the map while going offers a new destination, and the glasses follow it
  ("preparing your route", then the new way). Head up: a car navigator's map around you, the way
  ahead pointing up, the streets around, the next turn.
- Assistant: answers about something else (the weather to anything) or in another language are
  caught even when short.

## 0.25.0 + companion 0.18.0 (2026-12-09)

- Assistant: glyphOS's own commands done without a model, answered in the app's language — apps
  ("apri il meteo", "torna alla home"), the weather (any day, any city), timers (start, stop, how
  long left), notes ("prendi nota che…", "apri la nota sulla spesa"), the way somewhere ("portami
  al Duomo a piedi", "ferma la navigazione"), news, notifications, the time and the date,
  greetings, "cosa sai fare". The model only gets questions about the world, in a prompt in the
  user's language; its answer is cleaned (no tool-call scraps like "type"), put into the right
  language or dropped, and "non ho capito" when there is nothing sure to say. Asking it to speak
  another language, or to be something else, gets a fixed answer.
- Apps and widgets: an app owns its things, its widget picks from them. News (new): your feeds, the
  headlines, read on the glasses; the News widget shows one of its feeds. Stocks (new): your list,
  prices, five days drawn; the Stocks widget shows some of it, the Chart widget one. Weather: the
  city is set in the app. A widget's panel sends you to its app.
- Up to 14 apps in the carousel (8 before).

## 0.24.0 + companion 0.17.0 (2026-12-09)

- Assistant: always answers in the app's language; it gets only the tools a question can need (a
  greeting gets none: no weather for "ciao").
- Glasses → phone: 16 Bluetooth buffers instead of 3, and touches, app changes, head and
  notifications wait and go again when they are full (they were lost: "No buffer available").
- The log says how long a finger stayed on the bar.

## companion 0.16.0 (2026-12-09)

- Assistant: answers what is asked (a "hi" is a hello, not the weather); no more offers to make notes
  or open apps; tools only when needed. Typed questions answered in the language they are written in.
- Navigator: a map in glyphOS's look (MapLibre, OpenFreeMap's vector tiles: black, green roads);
  suggestions no longer replaced by older answers arriving late; the house number typed is kept.
  Head up shows the map also when you were already looking up as it started. The glasses' map
  draws the streets around the way. Starting is quicker (a fix from the last minutes is used).
- The app in Spanish, French, German and Portuguese too.

## 0.23.0 + companion 0.15.0 (2026-12-09)

- Updating: each lens shows "UPDATING GLYPHOS" and how far it is, instead of stuttering frames.
- Navigator: "Preparing your route" on the glasses at once (Go); the suggestions work again with the
  app in Italian (Photon refuses "it": no suggestions at all); a bigger map.
- App: each app on a page of its own, the whole screen; the splash fades into the app.

## 0.22.0 + companion 0.14.0 (2026-12-09)

- The left bar held 3 s goes home again from anywhere (also in an app that talks). The touch
  controller can report a long press twice: the carousel no longer took the second one as a choice.
- Navigator on the glasses: head up, the whole way on a map with you moving on it, arrival time and
  what is left; head down, the next turn sliding in when it changes. Tap swaps them. Stopping (here,
  on the phone, by the assistant) goes back to the Dashboard.
- Dashboard weather: the icon no longer over the city's name.
- App: one Language setting (Settings, at the top) for the app's words, the assistant and the
  translator; Italian throughout. Cities chosen from a list as you type, or "where I am"; the
  Navigator's search near you (or the Dashboard's city), and a tap on the map chooses a place.
- A new splash: the wordmark lights up and draws itself into the glasses, the versions under them.

## 0.21.0 + companion 0.13.0 (2026-12-09)

- Assistant: write to it from the phone (its page): the answer on the glasses and in the app.
- Navigator: the map works again (OpenStreetMap; CARTO now wants a key); up to three ways, drawn
  and listed (time, length, main roads), one to choose; Go and Stop only when they make sense.
  On the glasses, by mode: car (turn, distance, road, speed, the limit), bike (speed, time left),
  on foot (a compass to the next turn); arrival time and a line of how far along you are.
- Translate: listens as soon as it opens; what was said above, in its language; below, yours.
- Notes: a list (title, tags), each one to read; on the phone a list with search, and an editor.
  The assistant finds, reads, writes, deletes and shows them.
- Notifications: a new app with all of them; iPhone and Android ones already in the phone's list
  when the glasses connect come too; cleared on the phone, gone on the glasses.
- Status page: versions (glasses, app), frame time, free memory, uptime, link, messages, battery,
  the app's last log lines. The "glyphOS" page is gone.
- The weather icon on the phone: sun and cloud apart.

## 0.20.0 + companion 0.12.0 (2026-12-09)

- Carousel: a hold opens the app at once (no letting go); holding on no longer goes home.
- Dashboard weather: an icon and "6°" with the degree ring, the words beside it; sun and cloud
  apart in the "partly cloudy" icon (everywhere).
- Weather app: the temperature as big as the icon, the sky in words, LOW / HIGH labelled, a drop
  and the chance of rain (no bar); nothing crosses the column lines. The assistant's cards too.
- Timer: a stopwatch beside its countdown at the top. When it rings, the whole screen says "TIME'S
  UP" (tap: stop, back to where you were).

## 0.19.0 + companion 0.11.0 (2026-12-09)

- Dashboard editor: shapes, widgets dragged into the boxes and into the bottom strip (in the order
  you want). Tap a widget for its settings (stocks, news, weather, calendar…), in a panel.
- Your own widgets, up to eight: a text, any RSS feed, a stock, a countdown, the weather somewhere
  else, a value from any web address (JSON or text). In a box or in the strip.
- Fixed: the Dashboard's settings showed in every app's page (Assistant, Navigator…).
- Assistant: a voice wave while it listens; "Thinking" with bouncing dots, alone in the middle.
- Italian: the language you speak was lost when other AI settings were saved, so the phone guessed
  and English won. Now it listens in your language; if the iPhone's offline Italian hears nothing,
  Apple's online recognizer tries (better Italian). Common words ("timer", "minuti") tip it.
- The glasses' messages are handled in order (the right bar's Assistant shortcut opens, then listens).

## 0.18.0 + companion 0.10.0 (2026-12-09)

- Dashboard: a grid of 4 columns and 2 rows; every box (clock, next event, notifications, weather,
  stocks, chart, news) anywhere and any size. The clock can be small. Long headlines in small type
  over two lines. Weather "LOW 1  HIGH 8". The chart: symbol, price and change on one line.
- The app's Dashboard editor: the Dashboard as on the glasses, boxes you drag and resize with a finger,
  live. Prices in euro or dollars (converted). The calendar from the iPhone's own calendars (Apple,
  Google, Outlook, TimeTree synced), no .ics links.
- "Stocks and news" scrolls again (one headline, shorter). Stocks every minute, by themselves.
- Timer: started from the assistant or the phone, it counts down small at the top of the glasses,
  wherever you are; when it rings, it blinks there. The Timer app no longer opens by itself.
- Assistant: right bar held 2 s opens it listening; let go at once and it keeps listening until a tap.
  The weather for any day of the next 16, drawn as a card (icons, low and high, rain). Opens apps only
  when asked.
- Weather app: icons, the city, low on the left, 16 days four at a time.
- Brightness and the heads-up calibration show on the glasses (the degrees live while you look up).
- "Open on the glasses" always turns the screen on, on both lenses.
- App: the glasses icon right of "glyphOS"; a new settings icon.

## 0.17.0 + companion 0.9.0 (2026-12-09)

- **In an app the screen stays when the head goes down.** The Dashboard follows
  the head (off a few seconds after the last touch with the head down, also when
  you come back to it from an app); the left bar held 3 s leaves an app for it.
- **A Dashboard you lay out from the phone.** Two places on the right (next event,
  notifications, weather, three stocks, a stock's chart over the last days, news)
  and the bottom strip (stocks and news, one of them, or nothing); new DASH
  sections: weather, layout, chart. The phone's Dashboard sheet: the layout,
  stocks as chips, the chart's symbol, news from a list of sources (or any feed),
  the city, the calendars; saved as it changes, the app's lens shows it at once.
  The test notification is gone: notifications come by themselves.
- **A timer of any length** (runtime/src/timer.ts): from the phone (1 to 60
  minutes, or any), from the Timer on the glasses (double tap: the next length), or
  the assistant ("a timer for 5 minutes", start_timer). When it rings the Timer
  comes on show with the screen on (SELECT's new wake flag), flashing, and the
  phone says it.
- **The assistant listens in your language** ("You speak", in Settings): one
  recognizer, not a guess among several; and it opens an app only when asked
  for what the app shows.
- Brightness set from the phone turns the screen on, to see it. Head-up shows,
  live, where the head is against where the dashboard opens.
- Companion: the glasses as the logo by the name, a real gear for Settings, the
  screen's On and Off under their label, "Left temple" / "Right temple" on one
  line, Copy for the app's log; "Read the answers aloud" is gone.

## 0.16.1 + companion 0.8.1 (2026-12-09)

- **The left lens shows the apps.** The follower showed an app frame only when its
  count of frames matched the right arm's exactly; one frame counted differently
  (refused, lost) left it on "Opening" for good. Now it shows its newest frame of
  the app the right lens shows.
- **Head-up comes back.** The worn check no longer asks that the head looked ahead
  a moment before (with some calibrations it never held): upright and moving.
- Companion: Settings > Glasses reads each arm's own log (and copies it).

## 0.16.0 + companion 0.8.0 (2026-12-09)

- **Hold the right bar 3 s: the Assistant, listening.** From anywhere (an app, the
  carousel, the Dashboard): it opens and listens while the bar stays held; let go
  and it answers. The left bar held 3 s still goes to the Dashboard.
- **The assistant knows where it lives and drives the glasses.** It is told it is
  glyphOS's assistant on the glasses, which apps there are, and the language you
  spoke; new tools: get_weather (the next days) and open_app (with a view, e.g.
  Weather on the next days), opened after it answered ("I'm opening the weather").
  Apps can be opened "for" something (runtime/src/intent.ts).
- **The left lens shows the app opened from the phone:** a follower no longer
  turns a tab into the Dashboard when its app list is behind, and puts an app
  frame on show as soon as it has the one the right lens shows.
- **Any model on the phone, by name:** a Hugging Face repo ("owner/repo", or a
  link): the app finds its Q4_K_M GGUF, downloads it and uses it. Gemma 3 4B
  (Italian, and many languages) is the first preset. The model runs on the GPU
  (Metal) while the app is open, much faster; on the CPU with the phone locked.

## 0.15.1 + companion 0.7.0 (2026-12-09)

- **Apps no longer stay on "Opening".** The host's messages were handled only on
  their own event, and the event queue (16) filled with the other lens's views
  and touches: an EV_HOST was dropped and an app's drawing waited until the next
  message (opening the app again). They are handled every time round now, and
  the queue holds 64. The same left the left lens without the app.
- **Navigator in the app:** suggestions as you type (Photon, near you), the way
  on a map (CARTO's dark tiles) for car, bike or walk, with its length and time,
  before you go.
- **Speaking Italian on the phone:** Llama 3.2 3B (made for Italian among others)
  to download besides Qwen; the model's own chat template; and the assistant is
  told which language you spoke, so a small model answers in it.
- **Translate translates:** with the language known (the recognizer says it), a
  plain "translate this into ..." that small models follow, instead of JSON.
- **Faster words:** Transcribe sends shorter pieces (a 450 ms pause, 4 s at most);
  on the phone, the candidate languages are recognized at once, not in turn.
- Hello leaves the apps: it is the example in examples/hello.

## 0.15.0 + companion 0.6.0 (2026-12-09)

- **The app's lens: glyphOS itself, in WebAssembly.** Instead of the pixels over
  Bluetooth (slow, row by row), the app runs the glasses' own shell
  (companion/lens, built to static/lens.wasm) as a third lens: it follows the
  right arm's view (VIEW events, the packet the arms send each other) and draws
  the messages the phone sends the glasses. The same picture, at the phone's
  frame rate, for a few bytes a second. (MIRROR 2 still sends the pixels.)
- **"Opening" for ever, the first time an app was opened from the phone:** the
  left arm took the phone's SELECT for itself and stayed on its placeholder.
  Only the right arm chooses now.
- **The phone app no longer crashes when you talk.** iOS kills an app that asks
  for speech recognition without saying why, and the purpose string never got
  into Info.plist (PlistBuddy choked on an apostrophe): plutil now.
- Companion: a new icon (the glasses, the same light on both lenses); the splash
  folds shut vertically, faster; the versions under the name; the arms' batteries
  small, with icons; Connect and the screen's On / Off side by side.

## 0.14.0 + companion 0.5.0 (2026-12-09)

- **The app shows what the lenses show.** On the home page, live: the right arm
  sends the rows that change (MIRROR on, FRAME events, run-length coded, a few
  times a second, from a thread of its own) while the app is open.
- **Smoother motion.** Frames come as soon as they are due instead of waiting for
  the next shared tick (each lens already draws the moment it is seen, so they
  stay together); the Home pages slide with smoothstep over 520 ms instead of an
  in-out cubic (whose middle jumped three times the mean speed), the carousel
  with an ease-out quad.
- **Head-up:** the screen's worn check is gentler (looking ahead within 10 s,
  up to ~40 degrees of roll, off after 2 minutes perfectly still), and when it
  refuses, the log says why ("up but not taken: ...").
- **Companion in English.** The translator only asks the language to translate
  into; the other is found by itself, and what you say goes back into it.
- **Local AI on any iPhone.** Without Apple Intelligence (an iPhone 17e), Qwen 2.5
  (1.5B, or 3B) runs on the phone by llama.cpp: download it once in Settings, then
  it answers offline, with its tools (web search, notes, calendar...). Speech on
  the phone tries the likely languages and keeps the surest one.

## tools (2026-12-09)

- **One Bluetooth session for every command.** The first `scripts/glasses.sh`
  command (or `scripts/apps.sh`) connects and leaves a session running in the
  background that stays connected; every next command, and the apps, go through
  it at once. Ctrl+C on the apps stops the apps, not the connection.
  `scripts/glasses.sh status` / `stop`; it ends by itself after 30 minutes with
  nothing to do, and `scripts/ota.sh` ends it before flashing. `--no-session`:
  the old way. The log is in work/glasses-session.log.

## 0.13.0 + companion 0.4.1 (2026-12-09)

- **Hold 3 s: back to the Dashboard,** from an app or the carousel (both touch
  bars). In the carousel a hold now chooses when you let go, so holding on to
  3 s goes home without choosing. In the apps that listen (Assistant, Translate,
  Transcribe) a hold is speech: there, double tap for the carousel, then hold.
- **The screen comes on only on a head.** The G1 has no sensor for being worn, so
  the IMU tells: the glasses must have been looking ahead (upright, not rolled)
  a moment before, and moving, then look up. Glasses put down at an angle or
  turning in a bag stay dark; on and perfectly still for 45 s, they go off.
- **The left lens goes off with the right.** A lens whose page had been refused
  kept its picture (0.12.4) even when the screen went off: now off is off.
- **Translate and Transcribe wrap their errors** instead of cutting them.
- **Companion: the AI on the phone itself** (Apple Intelligence / Gemini Nano and
  the phone's speech recognizer), free and offline, is the default wherever no
  service with a key was set up. The settings say when the phone has no model.
- `make check-home`: the hold and the carousel, on both simulated lenses.

## companion 0.4.0 (2026-12-09)

- **New look, the lenses' own:** black, one green, Inter. It opens with the
  glasses' splash (the wordmark unfolds, a light runs across it, the line, then
  glyphOS's and the app's versions) and a new icon.
- **One page for everything:** the two lenses (connected, battery) with Collega,
  then the apps as tiles. A tile opens the app on the glasses; the Dashboard,
  the Navigator and Notes open a sheet with their settings first. Everything
  else is under the gear: screen, heads-up, AI, phone, the glasses' versions, the log.
- **The glasses are found.** The search went by name, and iOS can show a name it
  remembers instead of the advertised one: now by the link's service, arms the
  phone already holds are asked for too, and the app says what to check when
  nothing answers.

## 0.12.4 (2026-12-09)

- **The lenses no longer go black paging the Home** (Status to About, and back).
  Sliding from Status, its dials are images; with two pages of text on screen the
  last one sometimes did not fit the cache, the page named a missing image, and
  the whole list was refused: black, at random, on one lens or both. Now the dim
  ring is one image for all three dials, an image that does not fit is left out
  (never the page), the Home's cache is 64 KB, and a refused list keeps the
  picture on the panel instead of black.
- `make check-paging`: taps through the pages on both simulated lenses and
  reports any black frame (it found this one).

## 0.12.3 (2026-12-09)

- **Both lenses move together, whichever touch bar.** Each arm takes its own time
  to draw a frame and send it to the panel (the right one does more), so the
  slower lens showed every transition a little later. Now each arm draws the
  moment its frame will be seen, measured as it goes: the same instant on both.

## 0.12.2 (2026-12-09)

- **The microphone no longer stops after a moment ("Too short").** It waited for
  Bluetooth while sending; with the screen being drawn at the same time the PDM
  driver ran out of blocks and stopped for good. Now the speech waits in a queue
  (1.3 s) sent by a thread of its own, the driver has more blocks, and a stalled
  microphone starts again by itself.
- **The last words are not cut.** After the bar is let go, the voice apps wait
  for the pieces still on their way; the voice bar is drawn less often, leaving
  Bluetooth to the speech.

## 0.12.1 (2026-12-09)

- **The lenses no longer go dark while you page the Home.** A tap on the arm jolts
  the IMU and was taken for the head going down: the head now has to stay down
  600 ms, and not within 1.5 s of a touch.
- **Local AI, free, on the Mac.** `scripts/local-ai.sh setup` installs Ollama
  (Qwen 2.5 3B answers) and whisper.cpp (Whisper large-v3-turbo listens, any
  language), downloads the models and points `runtime/config.json` at them.
  `scripts/apps.sh` starts both by itself. The example config is now local.
- **The voice apps say what is wrong** instead of nothing: no sound from the
  microphone, too short, nothing heard, a server not started, a placeholder key.

## 0.12.0 + companion 0.3.0 (2026-12-08)

- **iPhone notifications on the glasses.** An iPhone app cannot read other
  apps' notifications; a paired accessory can (Apple Notification Center
  Service). The right arm pairs with the iPhone once (the phone app's More
  page: "Attiva"; iOS asks to pair), reads each new notification (app,
  title, text) and hands it to the phone app (NOTIFY, 0x86), which puts it
  on the Dashboard, for both lenses. The pairing is kept (Bluetooth bonds in
  the settings partition) and the link is encrypted again at each
  connection.
- **The phone's own model and recognizer on Android**: Gemini Nano through
  ML Kit's Prompt API (on the phones that have it), and Android's speech
  recognizer fed with the glasses' audio (Android 13+).
- **Spoken answers**: the assistant can say its answers (the phone's voice,
  or earphones; on a Mac, `say`). More page: "Risposte a voce".

## 0.11.0 + companion 0.2.0 (2026-12-08)

**Voice, an assistant, translation and a navigator.**

- **The glasses' microphone** (firmware): the right arm's PDM microphone
  (P1.13/P1.14, +12 dB as Even's), 16 kHz, IMA ADPCM (4 bits a sample),
  20 ms a message to the host (link v2 AUDIO, 0x85). The host turns it on
  (MIC, 0x08) or a hold does.
- **Hold to talk**: an app that talks (`talks: true`, BEGIN's flag) gets the
  long press: "hold" while the finger stays (the microphone on), "release"
  when it leaves; there a double tap opens the carousel.
- **Assistant**: hold, ask, let go; the answer on the glasses. It searches
  the web (DuckDuckGo, no key), reads pages, adds to your notes, calendar and
  reminders, and starts the Navigator.
- **Transcribe**: what is said around you, as text, in whatever language.
- **Translate**: whatever is spoken, in your language; what you say, in the
  other one.
- **Navigator**: turn by turn from the phone's GPS (OpenStreetMap: Photon,
  the FOSSGIS OSRM servers, Overpass for the limit), car, bike, foot.
- **Who answers, who listens** (`ai` in config.json, or the phone app's AI
  page): ChatGPT, Claude, DeepSeek, a server at home with OpenAI's API
  (Ollama or LM Studio with Qwen; a Whisper server), or the phone's own
  (iPhone: Apple Intelligence and its recognizer).
- **Phone app**: the new apps; AI, Navigator and More pages; updates of the
  glasses from the phone (SMP, as scripts/ota.sh); stays running with the
  phone locked (a setting); Android's notifications on the Dashboard. Its
  native part is `companion/native/glyph-native`.

## companion 0.1.0 (2026-12-08)

- **The phone app** (`companion/`, `scripts/companion.sh`): iPhone, Android,
  and Apple-silicon Macs. It runs the apps and the Dashboard itself and talks
  to both arms over Bluetooth, as `scripts/apps.sh` does from a computer; it
  sets brightness and head-up, and keeps the notes and the Dashboard's
  sources. See companion/README.md.
- The runtime's core no longer needs Node (`platform.ts`, `config.ts`): the
  same files run on a computer and in the phone app. On a computer the Node
  parts are `node-*.ts`. Apps that need a computer say so (`desktop: true`:
  Mac, Music); Notes reads its text through the platform.

## 0.10.0 (2026-12-08)

- **Recovery.** A watchdog restarts an arm that hangs (60 s: long enough for the
  bootloader to copy an update, as the watchdog keeps running across it). An arm that
  failed to come up three times in a row starts in **safe mode**: Bluetooth
  and updates only, no display, no shell, so a good build goes over the air
  as usual (`info` shows "SAFE MODE"). After ten minutes, or any restart, it
  tries the normal start again. (The bootloader cannot go back to the old
  image by itself; a build that dies before Bluetooth is up still needs
  this.)
- **Brightness**: in the carousel (tap brighter, double tap dimmer, hold to
  close), or `scripts/glasses.sh brightness auto|0..42`. Automatic uses the
  light sensor (TI OPT3007) with Even's curve, smoothed. Kept across
  restarts; the left lens takes the right's level.
- **In the case**: the screen goes off and the head does not turn it on.
- **The time of day survives a restart** (an update, a reset): kept in RAM
  that a restart keeps. Not a power cut: the host sets it again.

## 0.9.0 (2026-12-08)

**The two lenses show the same, always.**

- **App frames wait for both lenses.** Each arm gets the app's messages over
  its own Bluetooth link, so one could have a frame the other had not yet:
  Weather on the right, "opening" on the left. Now the left arm tells the
  right which frames it has, and the right shows a frame only once both
  have it (or after 0.6 s, so that a lost arm does not freeze the other);
  the left shows the frame the right says is on show, from the right's
  moment.
- **A new app starts on both arms in the same place in the stream**
  (L2_BEGIN, sent by the runtime before it draws): before, the left arm
  cleared the app when the right arm's view reached it over the arms' link,
  sometimes after the app had already arrived over Bluetooth, and threw it
  away ("opening" for ever).
- **The arms' link answers.** A new view is sent again every 12 ms until the
  left arm acknowledges it (it was every 250 ms): with Bluetooth busy, the
  left lens could lag behind by a quarter of a second and more.
- A screen the head opened stays on while the head is up (the one-minute
  limit of 0.8.0 is gone: it turned lenses off while reading).

## 0.8.3 (2026-12-08)

- **Apps open on the glasses.** The debug messages added in 0.7.2 and 0.8.0
  (off, head-up, touch) took the numbers 0x15-0x17, which are the draw
  protocol's upload (21) and evict (22): every upload of an app was taken
  for "off" and dropped, so its screen was empty ("no such list"), and evicts
  were taken for head-up calibration steps. They are 0x30-0x32 now, and the
  build checks that they stay clear of the draw protocol. The simulator
  never showed it: it has no debug messages.
- Recalibrate the head-up angle once: stray evicts may have changed it.

## 0.8.2 (2026-12-08)

- **Flow control on the bridge.** An app opening sends a burst of messages;
  the bridge wrote them as fast as Bluetooth took them, the arm's queue
  overflowed and pieces of the app went missing (an empty screen after
  "opening"). The bridge now keeps at most 6 messages on their way to each
  arm, waiting for the arm's answer to each, and the arm's queue holds 48.

## 0.8.1 (2026-12-08)

- **The two lenses in step, frame by frame.** The master sends when what is
  on show started, and its clock; the left arm learns the offset between the
  two clocks and starts every animation, page turn and refresh at the
  master's moment, with its frames on the master's ticks. Before, the left
  lens ran one link delay behind.
- **The screen fades** in (rising into place) and out (sinking), 260 ms,
  instead of popping on and off with the head.
- **Apps open on real glasses.** The runtime sent some uploads longer than
  the glasses take over Bluetooth ("a message was too long"); it now cuts
  every upload to fit, batched ones too.

## 0.8.0 (2026-12-08)

- **Both lenses tell the same time.** The left lens had its own clock (from
  its own start, or the host's), a minute apart at times; now it takes the
  master's, and the minute turns on both at once.
- **Head-up, calibrated.** In the carousel (hold the touch bar), *Head-up*:
  look ahead and tap, look up where the dashboard should open and tap. Or
  from the computer: `scripts/glasses.sh headup` (`reset` for the default).
  The IMU sits differently in every pair, so a fixed angle was wrong; the
  calibration is kept across restarts and updates.
- A screen the head opened goes off after a minute without a touch, even if
  the head stays up: no screen stuck on.
- **The apps with one command:** `scripts/apps.sh` starts the Bluetooth
  bridge and the runtime together (and installs the runtime the first time).
- **The touch bar after a real power-up.** The controller then starts asleep
  and slower than after a restart; glyphOS waits for it, resets it again if
  it does not say it started, and wakes it. `scripts/glasses.sh touch`
  shows its state and signal live.

## 0.7.3 (2026-12-08)

- **The panel recovers by itself.** It was stuck: the PMIC never cut its
  power, and with only its rails off the panel was still fed through its
  pins (chip select idles high). At every start glyphOS now cuts the rails
  with the four pins low, longer if the panel does not answer.
- If it still does not answer, the arm restarts cold by itself (3 s of the
  PMIC's hibernate) as soon as it leaves the case: the manual
  `scripts/glasses.sh off` should not be needed any more.

## 0.7.2 (2026-12-08)

- `scripts/glasses.sh off` switches an arm off completely (the PMIC's ship
  mode): every rail goes to 0 V and the PMIC starts over, which a restart of
  the chip never does. The arm comes back when it goes in the case. It does
  not work while the arm charges.

## 0.7.1 (2026-12-08)

- The panel's rails are switched off for 300 ms before they are switched on:
  the PMIC keeps them on across a restart of the chip, so the panel had not
  been powered up from scratch since Even's firmware, and one left in a bad
  state stayed in it.

## 0.7.0 (2026-12-08)

- **The panel's pins are the application core's.** The nRF5340 DK board file
  this build starts from forwards P0.10 and P0.11 to the network core (its
  UART). On the G1 they are the panel's MISO and CS: with them taken, the
  panel was never selected, read as 0x0000 and stayed dark, however it was
  driven. Even's firmware forwards only P1.01 and P1.00; so does glyphOS now.
  The emulator does not model which core owns a pin, so it never showed.

## 0.6.9 (2026-12-08)

- The -2 V line is reported as what the pin drives (its OUT bit) and how it is
  configured: 0.6.8 read it as an input, which says 0 for an output pin.

## 0.6.8 (2026-12-08)

- After powering the panel up, the log says what the PMIC reports: the load
  switch and BUCK2 registers and status, and the -2 V line. The panel answers
  0x0000 however it is driven (0.6.7): is it powered?

## 0.6.7 (2026-12-08)

The panel still answered 0x0000 at every speed and mode (0.6.6), while the left
arm's touch bar now works. The panel is now driven exactly as Even's firmware
drives it: SPIM4 through nrfx, not Zephyr's SPI driver (32 MHz, mode 0, RX
delay 2, SS duration 2, the SS pin driven by nrfx, high drive set by nrfx).

## 0.6.6 (2026-12-08)

- **The panel's SPI pins at high drive** (H0H1), as nrfx sets them for SPIM4 at
  32 MHz in Even's firmware; Zephyr's pin control left them at standard drive,
  too weak for 32 MHz. The panel's ID still read 0x0000 in both modes.
- The panel is probed at 32 and 8 MHz, modes 0 and 3; the log says which answers.
- The IMU/microphone rail (LDSW2) is powered on both arms, as Even's firmware
  does: the left arm's touch bar is on that I2C bus. A touch bar that did not
  come up is no longer polled (the left arm's log was full of I2C errors).

## 0.6.5 (2026-12-08)

From the real glasses (0.6.4): screens drawn, frames counted, nothing on the lens.
Compared with Even's own panel code (the reconstruction):

- **SPI mode 0** for the panel, as Even's firmware sets SPIM4 up (it was mode
  3). If the panel does not answer its ID (0x4010) in mode 0, mode 3 is tried;
  the log says which answered.
- **The luminance register is set**, with the display off and on again around
  it, as Even's firmware does after bringing the panel up. It never was: the
  panel's luminance stayed at its reset value.
- The touch bar is given up to two seconds to answer.

## 0.6.4 (2026-12-08)

First readings from real glasses (0.6.3): the link and the IMU work; the panel
answers its ID as 0x0000 and the touch bar does not answer at power-up.

- The panel no longer counts as failed when its ID reads 0x0000 (on the G1 it
  may not be wired for reading): the splash and the screens go to it.
- The touch bar: asked for its ID for up to half a second after power-up; if
  it never answers, the I2C devices that do are logged. An unknown chip ID is
  a warning. Its ID is in the diagnostics.
- The diagnostics carry the tilt in full degrees (it was clipped at -127).

## 0.6.3 (2026-12-08)

- **Fix**: the glyphOS link's messages were handled on Bluetooth's receive
  thread, whose stack is small (1.2 KB): a hello (which can draw a whole screen)
  or a diagnostics request overran it. They are now copied and handled on the
  display server's thread. The receive thread's stack is 2 KB as well.
- **Diagnostics and log over SMP** too (group 64, firmware/src/smp_diag.c): the
  channel updates use, so `scripts/glasses.sh info` and `log` work whenever
  `scripts/ota.sh` does. `info` then checks the glyphOS link on its own.

## 0.6.2 (2026-12-08)

- **Looking into real glasses**: `scripts/glasses.sh info | log | wake | sleep |
  tap | double | hold | display | bridge` (tools/glasses.py), over the glyphOS
  link. Each arm says how it came up (panel and its ID, touch bar, IMU and the
  tilt it reads, screen, frames drawn, gestures seen) and sends its log, kept
  in RAM (firmware/src/debug.c). `bridge` puts the runtime's apps on the glasses.
- The display server starts even if the panel did not answer, so the arm can
  still be looked into and updated; `glasses.sh display` tries the panel again.
- Link v2: 0x10-0x14 for this, answered by either arm (0x90, 0x91).

## 0.6.1 (2026-12-08)

- **Status's dials go round**: once the page has arrived, the lit ticks come
  on one by one, clockwise, at an even pace, and stop at the value. While the
  page slides in, the dial is dim; nothing fills up and snaps back.
- **`scripts/ota.sh` does the first install**: from Even's firmware (bind mode:
  in the case, lid open), with the Even app's heartbeat so the arm keeps the
  link, a question before replacing Even's firmware, and a wait for the arm to
  come back as glyphOS. README, Real glasses: the steps, one arm at a time.
  It reads Even's update zips too (their manifest is in a folder).
- Images are signed as version 0.0.0+0, as Even's are (was 1.6.6+0): no
  version check can refuse glyphOS, or Even's firmware put back afterwards.

## 0.6.0 (2026-12-08)

- **Home has a Dashboard**: the time, big; the next event from your calendar;
  the latest notification and how many; a ticker of stocks and news that
  scrolls by. Then Status and About. Tap / double tap move between them.
- **Apps back in the carousel** (long press), with two letters on each tile.
- **Status's dials fill clockwise**, tick by tick, up to their value (the left
  half from the bottom up, then the right half from the top down).
- **Link v2 DASH** (0x05): the Dashboard's lines, per section, from the host.
- **The runtime gathers the Dashboard's data**: calendar (iCalendar links),
  stocks (Yahoo Finance), news (RSS), notifications (`ui.notify` and
  `POST 127.0.0.1:8343/notify`). `runtime/config.json` (not in git).
- **Apps that do something**: Timer, Notes, Weather, Music (Spotify / Music on
  the Mac), next to Mac and Hello.
- Text goes to the glasses a character at a time, each kept there: a timer or a
  new slide costs a few bytes. Resource ids are used again once evicted, so an
  app can redraw all day. The glasses keep 256 resources; an app 64 KB; Home's
  memory is given back while an app is on show; the system heap is 192 KB.
- Both lenses show the same, pixel for pixel (compared in glyphsim).

## 0.5.0 (2026-12-08)

- **One row of tabs.** Status, About, then every app; tap goes to the next tab,
  double tap back, round and round. No carousel. Each tab slides in the way you
  moved, apps' screens too (the runtime slides an app's first screen in, and
  draws the same page indicator). In an app the long press is the app's; on
  Status and About it turns the screen off.
- **Both lenses always the same.** No more Left/Right on screen; the left lens
  shows the right arm's numbers (sent with its view over the arms' link,
  packet version 3), refreshed when the right lens refreshes.
- **Status**, Status and System together: three animated dials (battery, free
  memory, frame time against 17 ms) that fill as the page comes in, and uptime,
  the link and its messages. Refreshed every second. Clock and Motion are gone;
  the time is in the top bar of every screen.
- **New look**: one grid, a top bar (dot, name in small capitals, time,
  battery), labels in small capitals, a thin page indicator. Two new fonts,
  `small` and `clock`, for the firmware and for apps (`screen.header()`).
- **Apps in the emulator too.** The runtime reaches every pair of glasses it
  finds: glyphsim over TCP, and the emulator through its virtual phones, over
  the firmware's real Bluetooth link. Each pair gets its own copy of the apps.
  Uploads are cut below the firmware's 2048-byte message limit.
- The glyphOS link now lives on the **Nordic UART Service** (6e400001-...).
- 60 frames a second at most (was 90).

## 0.4.0 (2026-12-08)

- **Apps as tabs.** The glasses are a screen; apps run on a host (your
  computer now, the phone later) and draw on the lens. `shell/system.c` is the
  system: Home (the shell), the app tabs, the carousel, and what every input
  does. The firmware and glyphsim run the same code.
- **Link v2** (`shell/link_v2.h`): HELLO, TABS, TIME, SELECT and Glyph CFW's
  draw messages from the host; HELLO, TAB, INPUT and HEAD from the glasses. Over
  Bluetooth in the firmware (events as `0xA8` notifications, right arm only),
  over TCP (port 8342) in glyphsim.
- **The runtime** (`runtime/`): runs `apps/*/app.ts` on a computer with Node
  22.6+, draws with Glyph CFW, reloads an app when it is saved. Two apps:
  **Hello** and **Mac**. `scripts/run.sh` starts them.
- **Gestures**: long press opens the carousel (tap next, double tap back, long
  press open; the last item turns the screen off). Any gesture turns the screen
  on; a screen a gesture turned on goes off by itself after 30 s.
- **OTA updater**: `scripts/ota.sh list | flash | reset`. Both arms one after the
  other, skipped if already on that build, application core only unless
  `--net-core`.
- The arms' link carries the whole view (screen, tab, page, carousel), version 2
  of its packet: flash both arms with 0.4.0.
- Known: an app's tab on the left lens shows what the host draws for it only if
  the host is connected to that arm too.

## 0.3.0 (2026-12-08)

- glyphOS is its own firmware: written from scratch on nRF Connect SDK 2.5.1 in
  `firmware/` (board and power, JBD013 display, AW93203 touch bar, LSM6DSO head
  tracking, Bluetooth with SMP updates and the glyphOS link service). No code of
  the reconstructed G1 firmware, which is no longer needed.
- `docs/hardware.md`: the G1's hardware, as facts.
- Fonts of its own: Inter, generated by `tools/mkfont.py`.
- `scripts/setup.sh` fetches only the simulator; `scripts/build.sh` builds
  `firmware/` into `out/`.
- The network core is the reconstructed G1 one (`firmware/net_core/`, personal
  use only): it is what runs on the glasses, so the application talks to it as
  Even's does (role and pairing from the external flash, Bluetooth on the
  standard HCI endpoint, the ESB link between the arms).
- Both arms together: the master sends the shell's state to the slave over ESB
  every 250 ms and on every change; the slave's taps go to the master.
- Touch bar gestures (`shell/gesture.c`, shared by the firmware and glyphsim):
  tap, double tap, long press. The server also reads the bar's interrupt line
  itself, so no event is lost if an interrupt is.
- New splash: only the name and the version, Glyph-style motion.
- glyphsim (`make sim`): both lenses in real time in a browser, from the same
  drawing code.
- `scripts/run.sh`: glyphsim and the emulator on one page, with one command;
  the controls at the top drive both.
- Known: the clock starts at 00:00 until a phone sets it.

## 0.2.2 (2026-12-08)

- The display server's stack is 8 KB, taken from the system heap when the dashboard first
  opens, instead of 3.5 KB of static RAM. 0.2.1 restarted both lenses at head-up. In the
  simulator the deepest use measured since is 1.9 KB, so the cause was more likely the
  3.5 KB less for newlib's heap than an overflow; static RAM is now back to the stock size.
- Logs the stack's deepest use (`glyphOS: stack peak`) as a warning.

## 0.2.1 (2026-12-08)

- Display server on a thread of its own (3.5 KB stack): on the master lens the stock
  firmware streams the microphone from the main thread while the dashboard is open,
  so glyphOS never ran there (seen in the simulator: the master's events piled up).

## 0.2 (2026-12-08)

- Shell: pages (Clock, Status, Motion, System, About), rising in on head-up, sliding on taps.
- System page: uptime, frame cost, free memory, link messages.
- glyphOS link: Glyph CFW's draw protocol over Bluetooth (0xA7 writes); `tools/glyph_link.py`.
- Memory borrowed from the system heap; lists built on glyphOS's own thread
  (fixes both lenses crashing at head-up: the shell ran on the display thread's stack).
- Static RAM down to about 1.5 KB; list buffer 8 KB, lent only while the shell is up.
- Simulator: `sim/renode-turbo.patch` (one recorded frame per panel update, fast compression, quieter logs).
- Scripts: `setup.sh`, `build.sh`, `ncs-linux.sh`, `sim.sh`, `bench.sh`.

## 0.1 (2026-12-08)

- Core: expressions and display lists, identical to Glyph CFW on random tests.
- Boot splash.
