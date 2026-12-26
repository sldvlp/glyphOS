// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * pi: the coding agent running in Termux, on the lenses.
 *
 * Reading and paging (the glasses are slow to redraw, so everything here redraws once per event,
 * never per letter):
 *   - the whole conversation is paged one message at a time; a long message is cut into pages of
 *     six lines, and pages also turn one at a time;
 *   - tap turns down (next page, else the next message's first page); double tap turns up, and
 *     when it crosses into an earlier message it lands on that message's FIRST page, not its last;
 *   - at the very bottom of the conversation a tap talks instead: the phone's own speech
 *     recognition writes what you say, a tap ends and sends it to pi, a double tap throws it away;
 *   - pi's answer streams in as it is written - but the lenses redraw only where it matters: when
 *     the new words land on the open page, or when the message gains a page (so "(1/3)" and
 *     "ДАЛЕЕ" grow with the answer). Elsewhere the text grows in memory only; pages never turn
 *     by themselves - only the reader's taps move them.
 *
 * The bar shows what pi is doing (READY / WORKING / WRITING / AT <tool> / OFFLINE) and, while
 * you talk, ЗАПИСЬ next to it; right after them,  12/123 (1/2):  message/message, page/page when
 * the message runs over. The gestures answered right now sit in the bar's other corner, as  ·
 * and  ·· . Your words carry ВЫ:, a tool call pi made carries ИНСТРУМЕНТ:, what the tool printed
 * carries РЕЗУЛЬТАТ:; pi's own answers carry no label. The thin bar along the very bottom edge is
 * where the page stands inside a long message.
 *
 * Talking to pi: a small bridge (bridge-src.ts) runs inside Termux on this same phone, holding
 * `pi --mode rpc --continue`; this app talks to it over a WebSocket on 127.0.0.1:8765. It sets
 * that up by itself: when nothing answers - or an older bridge answers - the app pushes the
 * bridge into Termux and starts it through Termux's RUN_COMMAND (GlyphNative, the phone app's
 * native part). Leave the app by holding the left bar (right held is Juno, as everywhere).
 */
import type { App, UI } from "../../runtime/src/api.ts";
import { GlyphNative } from "../../companion/src/native.ts"; // this app is Android's only
import { missing, transcribe } from "../../runtime/src/ai.ts";
import { Segmenter, concat } from "../../runtime/src/audio.ts";
import { BRIDGE } from "./bridge-src.ts";

// The page as drawn: margins 40, the counter in the bar itself, six rows of body under it, and
// the page bar flush with the bottom edge of the lens.
const W = 560, ROWS = 6, TOP = 48, PITCH = 24, BAR = 196;

// pi's own answers carry no label: it is the only text without one, and tools and your words
// stand out instead.
const LBL: Record<Msg["role"], string> = { u: "ВЫ:", a: "", t: "ИНСТРУМЕНТ:", o: "РЕЗУЛЬТАТ:" };
const LV = { u: 10, a: 15, t: 12, o: 10 } as const;
type Msg = { role: "u" | "a" | "t" | "o"; text: string; ls?: string[] };

// pi's markdown is full of blank lines and tabs: on six short rows they read as holes, so the
// text is tidied once, when it arrives - lines kept, everything else folded.
const tidy = (t: string) => t.replace(/\t/g, " ").replace(/ {2,}/g, " ").replace(/ *\n */g, "\n").replace(/\n{2,}/g, "\n").trim();

let V: UI | null = null;      // the app's screen maker (wrap and draw need it)
let msgs: Msg[] = [];         // the conversation, oldest first
let cur = { i: 0, p: 0 };     // the message on show and its page (0-based)
let act = "idle";             // what the bridge last said pi is doing
let link = false;             // the WebSocket is up
let settingUp = false;        // the bridge was just (re)started in Termux, give it a beat
let note = "";                // the one-line problem, if any (shown along the bottom)
let rec = false;              // talking now: the microphone is open, the words gather below
let draft = "", heard: string[] = [];
let pending = "";             // what we sent pi, waiting for its echo of it (shown once only)
let live: Msg | null = null;  // the answer pi is writing right now, sitting in msgs, or null
let ws: WebSocket | null = null;
let dial: ReturnType<typeof setTimeout> | null = null;
let deaf: ReturnType<typeof setTimeout> | null = null; // hello sent, its answer still awaited
let drawnPg = 0; // pages of the shown message at the last frame (streaming grows this)

// Wrapping happens once per message and is kept: re-paging must not re-wrap (it is the slow part
// and pages turn often). The first line's label takes room from the wrap, so nothing overflows.
const lw = (m: Msg): number => (LBL[m.role] ? V!.measure(LBL[m.role] + " ", "text") : 0);
const lines = (m: Msg): string[] => m.ls ?? (m.ls = V!.wrap(m.text, W - lw(m) - 6));
const pages = (m: Msg): number => Math.max(1, Math.ceil(lines(m).length / ROWS));
const atBottom = (): boolean => msgs.length > 0 && cur.i === msgs.length - 1 && cur.p >= pages(msgs[cur.i]) - 1;

/** The bar: what pi is doing. Tool names come from the bridge (BASH, READ, EDIT...). */
function status(): string {
  if (!link) return settingUp ? "SETUP" : "OFFLINE";
  if (act === "idle") return "READY";
  if (act === "work") return "WORKING";
  if (act === "write") return "WRITING";
  if (act === "down") return "PI DOWN";
  return "AT " + act.toUpperCase();
}

function draw(): void {
  const ui = V;
  if (!ui) return;
  if (again) { clearTimeout(again); again = null; } // this draw stands for any queued one
  if (msgs.length) {
    const pg = pages(msgs[cur.i]);
    if (cur.p >= pg) cur.p = pg - 1; // a streaming answer settled shorter than it grew
    drawnPg = pg; // what the reader was last shown: page count changes must reach the bar
  }
  // The gestures this screen answers, in the bar's right corner: a dot for a tap, two for a
  // double (no bottom hints: the bottom edge is the page bar's). At the very end a tap talks,
  // but a double still goes back - so that half of the hint stays.
  const back = msgs.length > 0 && (cur.i > 0 || cur.p > 0);
  const right = rec
    ? "· ОТПРАВИТЬ  ·· ОТМЕНА"
    : !link
      ? "ПОДКЛЮЧЕНИЕ"
      : !msgs.length || atBottom()
        ? "· ГОВОРИТЬ" + (back ? "  ·· НАЗАД" : "")
        : "· ДАЛЕЕ  ·· НАЗАД";
  // pi's state, and while talking a separate ЗАПИСЬ next to it (pi keeps its own state through
  // a recording); then message/message, and page/page in brackets when the message runs over.
  let title = status() + (rec ? "  ЗАПИСЬ" : "");
  if (msgs.length) {
    const pg = pages(msgs[cur.i]);
    title += "  " + (cur.i + 1) + "/" + msgs.length + (pg > 1 ? " (" + (cur.p + 1) + "/" + pg + ")" : "");
  }
  const s = ui.screen(0).header(title, right);
  // The body: the draft while talking, else this message's lines for this page, the first one
  // carrying who it is from (pi's own answers carry no label).
  if (rec && draft) ui.wrap(draft, W).slice(-ROWS).forEach((l, k) => s.text(l, 40, TOP + k * PITCH, { level: 10 }));
  else if (msgs.length) {
    const m = msgs[cur.i], lab = LBL[m.role], w = lw(m);
    lines(m).slice(cur.p * ROWS, cur.p * ROWS + ROWS).forEach((l, k) => {
      if (!l) return;
      const first = cur.p === 0 && k === 0;
      if (first && lab) s.text(lab, 40, TOP + k * PITCH, { level: 8 });
      s.text(l, first ? 40 + w : 40, TOP + k * PITCH, { level: LV[m.role] });
    });
  } else {
    s.text(link ? "ПОКА ПУСТО" : settingUp ? "БУЖУ PI В TERMUX" : "ПОДКЛЮЧАЮСЬ К PI", 320, 90, { center: true, level: 13 });
    if (link) s.text("нажми · чтобы говорить", 320, 124, { font: "small", level: 6, center: true });
  }
  if (note) s.text(note.slice(0, 44), 40, BAR - 22, { font: "small", level: 9 });
  else if (msgs.length && pages(msgs[cur.i]) > 1) { // a thin track and knob, flush with the bottom edge
    const pg = pages(msgs[cur.i]), w = Math.max(30, Math.round(W / pg));
    s.line(40, BAR + 1, 600, BAR + 1, 2);
    s.box(40 + Math.round((W - w) * cur.p / (pg - 1)), BAR, w, 3, { fill: 8, radius: 1 });
  }
  ui.show(s);
}

// Bridge events can come faster than the lenses take a frame, and one moment of pi's life often
// sends several (its state, then the message): this makes waiting redraws into one, so the page
// is sent no more than the screen actually changed.
let again: ReturnType<typeof setTimeout> | null = null;
function queue(): void { if (!again) again = setTimeout(() => { again = null; draw(); }, 150); }

// ── the bridge: WebSocket in, pi out ─────────────────────────────────────────

// The bridge is the app's own file; when its protocol moves on, an old one still running gets
// replaced rather than argued with. v:2 knew tool entries, v:3 streams answers ("part") and marks
// the finished one ("fin"), v:4 adds tool output ("o").
const PROTO = 4;

function connect(): void {
  if (dial) clearTimeout(dial);
  if (ws) try { ws.close(); } catch { /* gone already */ }
  let sock: WebSocket | null = null;
  try { sock = new WebSocket("ws://127.0.0.1:8765"); } catch { sock = null; } // the bridge, same phone
  if (!sock) { retry(); return; }
  ws = sock;
  // A closed socket reports in late, after the next one is already open: its answers belong to
  // the past, and must not put out the live connection.
  sock.onopen = () => {
    if (ws !== sock) return;
    link = true; settingUp = false; note = "";
    sock!.send(JSON.stringify({ c: "hello", v: PROTO }));
    // hello answered means history answered: a bridge whose pi was asleep can take a moment,
    // but if nothing at all comes back the link is a dead end - hang up and dial again.
    if (deaf) clearTimeout(deaf);
    deaf = setTimeout(() => { deaf = null; if (ws === sock && !msgs.length) { try { sock.close(); } catch { /* gone */ } } }, 6000);
    draw();
  };
  sock.onmessage = (ev) => { if (ws !== sock) return; if (deaf) { clearTimeout(deaf); deaf = null; } let m: any; try { m = JSON.parse(ev.data); } catch { return; } onEvt(m); };
  sock.onclose = () => { if (ws !== sock) return; ws = null; if (link) { link = false; draw(); } retry(); };
  sock.onerror = () => { /* onclose follows */ };
}

// Nothing answered, or an older bridge answered: on the phone, ask Termux to (re)start it (one
// login shell in a background session: it writes the bridge's text from base64, stops the old
// copy by its pid file, then exec's node - the session itself holds the bridge up). Then dial.
const bridgeCmd = (): string => {
  const b64 = btoa(BRIDGE); // the bridge's source is plain ASCII
  return (
    "mkdir -p $HOME/.glyphos-pi && printf %s '" + b64 + "' | base64 -d > $HOME/.glyphos-pi/bridge.mjs; " +
    "[ -f $HOME/.glyphos-pi/pid ] && kill $(cat $HOME/.glyphos-pi/pid) 2>/dev/null; sleep 1; " +
    "cd $HOME/.glyphos-pi && exec node bridge.mjs >> log 2>&1"
  );
};

function retry(): void {
  if (dial) return;
  dial = setTimeout(async () => {
    dial = null;
    if (!settingUp) {
      settingUp = true;
      draw();
      try { await GlyphNative.runTermux({ command: bridgeCmd() }); } catch { settingUp = false; }
    }
    connect();
  }, settingUp ? 2500 : 5000); // after a start, the port needs a beat
}

// A bridge from an older app answers without v (or an old v): it does not know tool entries, for
// instance. It is the app's own file, so it is quietly replaced and dialed again - once per open,
// so a bridge that stays old cannot spin the loop.
let upgrading = false;
function upgradeBridge(): void {
  upgrading = true;
  settingUp = true;
  draw();
  void (async () => {
    try { await GlyphNative.runTermux({ command: bridgeCmd() }); } catch { settingUp = false; }
    connect();
  })();
}

function onEvt(m: any): void {
  if (m.e === "msgs") {
    if ((m.v ?? 1) < PROTO && !upgrading) { upgradeBridge(); return; }
    msgs = m.m.map((x: [string, string]) => ({ role: x[0] as "u" | "a" | "t" | "o", text: tidy(x[1]) }));
    live = null;
    cur.i = Math.max(0, msgs.length - 1); cur.p = 0; // open at the last message, on its first page
    act = m.s ?? "idle";
  } else if (m.e === "part") {
    // An answer being written: it grows in the list always, but the lenses only get a new frame
    // when the new words actually land on the page the reader has open - the streaming message's
    // last page. Reading page one while pi writes page four costs no redraw at all; the next tap
    // draws everything fresh anyway.
    const t = tidy(m.t);
    if (live) {
      live.text = t; live.ls = undefined; // its wrap starts over: the text changed
      // Redraw when the reader sits on the message being written and either the new words landed
      // on the open page, or the page count itself grew - so "(2/4)" and the "ДАЛЕЕ" hint appear
      // as the answer lengthens, without the page ever turning by itself. The fall-through
      // queue() at the end of onEvt must not undo this choice.
      const pg = pages(live);
      if (cur.i === msgs.indexOf(live) && (cur.p >= pg - 1 || pg !== drawnPg)) queue();
      return;
    }
    if (t) {
      live = { role: "a", text: t };
      msgs.push(live);
      cur.i = msgs.length - 1; cur.p = 0; // a new message: the eye goes to its first page
      queue();
    }
  } else if (m.e === "msg") {
    if (m.r === "u" && tidy(m.t) === pending) pending = ""; // our own voice, shown at once: the echo passes
    else if (m.fin && live) { const at = msgs.indexOf(live); live.text = tidy(m.t); live.ls = undefined; live = null; if (cur.i === at) queue(); } // the finished answer takes the streamed one's place
    // a tool call or another turn's message joins the list and becomes the one on show (first
    // page); the streamed one, if any, keeps waiting for its own fin - clearing it here was how
    // answers ended up written twice.
    else { msgs.push({ role: m.r, text: tidy(m.t) }); cur.i = msgs.length - 1; cur.p = 0; queue(); }
    // Inside a message nothing turns by itself: pages only move where the reader's taps push them.
  } else if (m.e === "state") {
    if (act === m.s) return;                   // same as before: the bar would only redraw for nothing
    act = m.s;
    if (m.s === "idle" || m.s === "down") note = "";
  } else if (m.e === "err") note = "PI: " + String(m.t).slice(0, 34);
  else return;
  queue();
}

// ── talking: the phone's speech recognition, the glasses' microphone ─────────

// Whole sentences: a real pause, or eight seconds at most (as in the Captions app); each sentence
// goes to the recognizer one at a time, what came meanwhile waits its turn.
const waiting: Int16Array[] = [];
let busy = false;
const segmenter = new Segmenter((speech) => { waiting.push(speech); void pump(); }, 650, 8000);
async function pump(): Promise<void> {
  if (busy) return;
  while (waiting.length) {
    const speech = concat(waiting.splice(0));
    busy = true;
    try {
      const heardOne = await transcribe(speech);
      if (heardOne.text) heard.push(heardOne.text);
      if (heardOne.error) note = heardOne.error.slice(0, 34);
    } catch (e) { note = (e as Error).message.slice(0, 34); }
    busy = false;
    if (rec) { draft = heard.join(" "); queue(); } // once per sentence: pages are not redrawn per letter
  }
}

function startTalk(ui: UI): void {
  const lack = missing("speech"); // the recognizer not on the phone yet
  if (lack) { note = lack.slice(0, 34); draw(); return; }
  rec = true; heard = []; draft = ""; note = "";
  ui.listen(true);
  draw();
}

async function stopTalk(ui: UI, send: boolean): Promise<void> {
  rec = false;
  ui.listen(false);
  segmenter.flush();                                  // the last words, said but not cut yet
  let n = 0;
  while ((busy || waiting.length) && n++ < 40) await new Promise((r) => setTimeout(r, 150)); // up to 6 s
  const text = heard.join(" ").replace(/\s+/g, " ").trim();
  heard = []; draft = "";
  if (text && send) {
    msgs.push({ role: "u", text });                   // show it at once; pi's echo will match and pass
    pending = text;
    cur.i = msgs.length - 1; cur.p = 0;
    if (ws && link) ws.send(JSON.stringify({ c: "prompt", t: text }));
    else note = "НЕ ПОДКЛЮЧЕНО: ПОВТОРИ";
  }
  draw();
}

export default {
  name: "Pi",
  // The microphone is ours while talking; it is turned off when the app goes.
  talks: true,
  juno: {
    does: { en: ["The pi coding agent in Termux: its conversation on the lenses, your voice to it"] },
    say: { en: ["open pi", "ask pi to fix the tests"] },
  },
  start(ui) {
    V = ui;
    connect();
    draw();
  },
  input(gesture, ui) {
    V = ui;
    if (gesture !== "tap" && gesture !== "double") return; // held and released are the shell's, not ours
    if (rec) {                                        // talking: a tap ends it, a double throws it away
      if (gesture === "tap") void stopTalk(ui, true);
      else void stopTalk(ui, false);
      return;
    }
    if (gesture === "tap") {
      if (!msgs.length || atBottom()) startTalk(ui);  // nowhere left to go down: talk instead
      else {
        if (cur.p < pages(msgs[cur.i]) - 1) cur.p++;  // the next page of the same message
        else { cur.i++; cur.p = 0; }                  // else the next message, from its first page
        draw();
      }
    } else if (cur.p > 0) { cur.p--; draw(); }        // the page before
    else if (cur.i > 0) { cur.i--; cur.p = 0; draw(); } // or the message before: its FIRST page, however long
  },
  audio(pcm) {
    if (rec) segmenter.push(pcm);
  },
  stop() {
    if (dial) clearTimeout(dial);
    dial = null;
    if (deaf) { clearTimeout(deaf); deaf = null; }
    if (again) { clearTimeout(again); again = null; }
    if (rec) { rec = false; V?.listen(false); }
    live = null;
    upgrading = false; // the next open may try the bridge upgrade again
    if (ws) try { ws.close(); } catch { /* gone */ }
    ws = null;
    link = false;
    V = null;
  },
} satisfies App;
