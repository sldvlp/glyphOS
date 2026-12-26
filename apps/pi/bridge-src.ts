// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The pi bridge, kept here as one string of plain JavaScript (Node, nothing to npm install), so
 * the app can carry it into Termux itself in a single command. The bridge:
 *
 *   - runs `pi --mode rpc --continue`: pi's own RPC, one JSON object per line on stdin/stdout;
 *     --continue keeps the newest session of $HOME, so the app shows pi's history and what you
 *     say on the glasses goes into that same session;
 *   - serves it to the glyphOS app over a WebSocket, 127.0.0.1:8765 (the app runs on the same
 *     phone; PI_BRIDGE_HOST=0.0.0.0 lets a computer reach it too).
 *
 * The words between the app and the bridge, one JSON object per WebSocket message:
 *   app -> bridge   {"c":"hello","v":2}  {"c":"prompt","t":"text"}  {"c":"abort"}
 *   bridge -> app   {"e":"msgs","v":2,"m":[["u"|"a"|"t","text"],...],"s":state}  history, on hello
 *                   {"e":"msg","r":"u"|"a"|"t","t":"text","fin":1}   a message completed now
 *                   {"e":"part","t":"text"}                         an answer so far, while written
 *                   {"e":"state","s":state}                             what pi is doing
 *                   {"e":"err","t":"text"}                              a prompt was refused
 * state: "idle" ready | "work" a run going | "write" an answer being written | a tool's name
 * while one runs | "down" pi not running.
 *
 * Run it by hand in Termux with:  node bridge.mjs  (the app installs and starts it itself).
 * Keep it ASCII: the app base64s this string; no backticks or ${ so it sits safely in one.
 */
export const BRIDGE = `
// glyphOS pi bridge: pi, in RPC mode, behind a WebSocket. Node only, no packages.
import net from "node:net";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { writeFileSync, existsSync, readFileSync, readdirSync } from "node:fs";

const PORT = Number(process.env.PI_BRIDGE_PORT || 8765);
const HOST = process.env.PI_BRIDGE_HOST || "127.0.0.1"; // same phone: loopback is enough
const DIR = process.env.PI_BRIDGE_CWD || process.env.HOME || "."; // pi works and keeps its sessions here

// pi by name needs Termux' PATH; a background RUN_COMMAND session may not carry it, so take the
// Termux bin directly when it is there (PI_BIN says otherwise).
const PI = process.env.PI_BIN ||
  ["/data/data/com.termux/files/usr/bin/pi", (process.env.HOME || "") + "/../usr/bin/pi"]
    .find(p => existsSync(p)) || "pi";

let pi = null, tail = "", seq = 0, waiting = new Map(), clients = new Set(), state = "down";

// Our pid, so the app's next setup command can stop this one before starting a new copy.
try { writeFileSync((process.env.HOME || ".") + "/.glyphos-pi/pid", String(process.pid)); } catch {}

// -- pi: RPC over its stdin/stdout ---------------------------------------------

function startPi() {
  if (pi) return;
  // Termux' coreutils patch shebangs, a plain execve from node does not: a "#!" pi runs through
  // this very node instead (its own binary, where there is one, runs straight).
  let shell = false;
  try { shell = readFileSync(PI).subarray(0, 2).toString() === "#!"; } catch {}
  const [exe, args] = shell ? [process.execPath, [PI, "--mode", "rpc", "--continue"]] : [PI, ["--mode", "rpc", "--continue"]];
  pi = spawn(exe, args, { cwd: DIR });
  tail = "";
  // Strict LF framing: readline is not safe, it also splits on marks that are legal in JSON.
  pi.stdout.on("data", (b) => {
    tail += b.toString("utf8");
    let at;
    while ((at = tail.indexOf("\\n")) >= 0) {
      const line = tail.slice(0, at).replace(/\\r$/, "");
      tail = tail.slice(at + 1);
      if (line) { try { onPi(JSON.parse(line)); } catch {} }
    }
  });
  pi.stderr.on("data", (b) => process.stderr.write("pi: " + b)); // diagnostics, never protocol
  pi.on("exit", () => {
    pi = null; state = "down"; tell({ e: "state", s: state });
    // questions asked of that pi can never be answered now: let their waiters know at once
    // (the app then gets an empty history or a refusal, and a later dial gets the real thing)
    for (const f of waiting.values()) f({ success: false, error: "pi stopped" });
    waiting.clear();
    setTimeout(startPi, 4000);
  });
  state = "idle";
}

function toPi(o) { if (pi && pi.stdin && pi.stdin.writable) pi.stdin.write(JSON.stringify(o) + "\\n"); }
function askPi(o, done) { const id = "b" + ++seq; o.id = id; waiting.set(id, done); toPi(o); }

// pi's events, kept to what the app draws: finished messages, tool calls as they are called,
// and a coarse state. The answer streams too: while it is written, a "part" carries the text so
// far (no more than a few times a second, since every redraw costs the lenses a frame).
let stream = null; // contentIndex -> text, while one assistant message is being written
let partDue = null;
function joined() { return Object.values(stream || {}).join("\\n"); }
function schedulePart() {
  if (partDue) return;
  partDue = setTimeout(() => { partDue = null; const t = joined(); if (t.trim()) tell({ e: "part", t }); }, 700);
}

function onPi(m) {
  if (m.type === "response") { const f = waiting.get(m.id); if (f) { waiting.delete(m.id); f(m); } return; }
  if (m.type === "message_start" && m.message && m.message.role === "assistant") stream = {};
  else if (m.type === "message_update" && m.assistantMessageEvent) {
    const u = m.assistantMessageEvent;
    if (u.type === "text_start") { stream = stream || {}; stream[u.contentIndex] = ""; }
    else if (u.type === "text_delta") { stream = stream || {}; stream[u.contentIndex] = (stream[u.contentIndex] || "") + u.delta; schedulePart(); }
    else if (u.type === "text_end") { stream = stream || {}; stream[u.contentIndex] = u.content || stream[u.contentIndex] || ""; schedulePart(); }
    // The fact of a tool call, the moment pi decides on it - the name only, its arguments are
    // nobody's business on a lens. (message_end is asked not to repeat what was told here.)
    else if (u.type === "toolcall_start" && u.toolName) tell({ e: "msg", r: "t", t: String(u.toolName).toUpperCase() });
    if ((u.type === "text_delta" || u.type === "thinking_delta") && state !== "write") { state = "write"; tell({ e: "state", s: state }); }
  } else if (m.type === "message_end") {
    const r = m.message && m.message.role;
    if (r === "assistant") {
      const streamed = stream !== null;
      const partial = joined(); // what was streamed, in case the final blocks lost it
      stream = null;
      if (partDue) { clearTimeout(partDue); partDue = null; }
      let first = true;
      for (const [k, t] of blocks(m.message)) {
        if (k === "t" && streamed) continue; // it was announced at toolcall_start
        tell({ e: "msg", r: k, t, fin: k === "a" && first ? 1 : 0 }); // fin: replaces the streamed text
        if (k === "a") first = false;
      }
      // something streamed but the finished message carries no text (an abort, an error): the
      // app still needs its fin, or the streamed entry would hang and swallow the next answer
      if (streamed && first && partial.trim()) tell({ e: "msg", r: "a", t: partial, fin: 1 });
    } else if (r === "user") {
      for (const [k, t] of blocks(m.message)) tell({ e: "msg", r: k, t });
    }
  } else if (m.type === "tool_execution_start") { state = (m.toolName || "TOOL").slice(0, 8).toUpperCase(); tell({ e: "state", s: state }); }
  else if (m.type === "tool_execution_end") { const t = textOf(m.result && m.result.content).trim(); if (t) tell({ e: "msg", r: "o", t: cut(t) }); }
  else if (m.type === "agent_start") { state = "work"; tell({ e: "state", s: state }); }
  else if (m.type === "agent_settled") { state = "idle"; tell({ e: "state", s: state }); }
}

// The parts of an AgentMessage worth a page: user and assistant text, and tool calls as their
// own entries ("t") - the fact of the call, just the tool's name: its arguments would fill
// pages with details nobody reads on a lens. Tool results are left out too.
function blocks(msg) {
  const r = msg.role === "user" ? "u" : "a";
  const c = msg.content;
  if (msg.role === "toolResult") { const t = textOf(c).trim(); return t ? [["o", cut(t)]] : []; }
  if (typeof c === "string") return c.trim() ? [[r, c.trim()]] : [];
  if (!Array.isArray(c)) return [];
  const out = [];
  for (const b of c) {
    if (!b) continue;
    if (b.type === "text" && String(b.text || "").trim()) out.push([r, String(b.text).trim()]);
    else if (b.type === "toolCall") out.push(["t", String(b.name || "TOOL")]);
  }
  return out;
}

// The tool's output, trimmed to about two pages: the fact of the call is one line, its result
// stays short enough to be worth flipping to.
function textOf(c) { return Array.isArray(c) ? c.filter((b) => b && b.type === "text").map((b) => b.text || "").join("\\n") : String(c || ""); }
function cut(t) { return t.length > 600 ? t.slice(0, 597) + "..." : t; }

// -- WebSocket: the smallest that works (handshake, text frames, ping, close) ----

function frame(sock, op, pay) {
  let head;
  if (pay.length < 126) head = Buffer.from([0x80 | op, pay.length]);
  else if (pay.length < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | op; head[1] = 126; head.writeUInt16BE(pay.length, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x80 | op; head[1] = 127; head.writeBigUInt64BE(BigInt(pay.length), 2); }
  sock.write(Buffer.concat([head, pay]));
}
function tell(o) { for (const c of clients) { try { frame(c, 1, Buffer.from(JSON.stringify(o), "utf8")); } catch {} } }

function attach(sock, rest) {
  clients.add(sock);
  let buf = rest, frag = [];
  sock.on("data", (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) { // one whole frame at a time; wait when the bytes are not all in yet
      if (buf.length < 2) return;
      const op = buf[0] & 15, fin = (buf[0] & 128) !== 0, masked = (buf[1] & 128) !== 0;
      let n = buf[1] & 127, at = 2, mk = null;
      if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); at = 4; }
      else if (n === 127) { if (buf.length < 10) return; n = Number(buf.readBigUInt64BE(2)); at = 10; }
      if (masked) { if (buf.length < at + 4) return; mk = buf.subarray(at, at + 4); at += 4; }
      if (buf.length < at + n) return;
      let pay = buf.subarray(at, at + n);
      if (masked) { const u = Buffer.alloc(n); for (let i = 0; i < n; i++) u[i] = pay[i] ^ mk[i & 3]; pay = u; }
      buf = buf.subarray(at + n);
      if (op === 8) { sock.end(); clients.delete(sock); return; } // close
      if (op === 9) { frame(sock, 10, pay); continue; }           // ping -> pong
      if (op === 1 || op === 2) {                                 // text (possibly in pieces)
        if (!fin) { frag.push(pay); continue; }
        const body = frag.length ? (frag.push(pay), Buffer.concat(frag)) : pay;
        frag = [];
        onMsg(sock, body.toString("utf8"));
      }
    }
  });
  sock.on("error", () => {});
  sock.on("close", () => clients.delete(sock));
}

function onMsg(sock, s) {
  let m; try { m = JSON.parse(s); } catch { return; }
  if (m.c === "hello") { // a fresh app: its whole view is the history, then events carry it on
    // pi must be up before history can be asked of it: a dead pi is started first, and the
    // fetch waits for it to come to life (the app also re-dials if no answer arrives).
    if (!pi) {
      startPi();
      setTimeout(() => onMsg(sock, s), 1500);
      return;
    }
    askPi({ type: "get_messages" }, (r) => send(sock, {
      e: "msgs",
      v: 4, // protocol version: an app that knows a newer one replaces this bridge (v:4: tool results)
      m: r.success ? (r.data.messages || [])
        .filter((x) => x.role === "user" || x.role === "assistant" || x.role === "toolResult")
        .flatMap((x) => blocks(x)) : [],
      s: state,
    }));
  } else if (m.c === "prompt") {
    if (!pi) startPi();
    askPi({ type: "prompt", message: String(m.t || "").slice(0, 20000), streamingBehavior: "followUp" },
      (r) => { if (!r.success) send(sock, { e: "err", t: r.error || "refused" }); });
  } else if (m.c === "abort") toPi({ type: "abort" });
}

function send(sock, o) { try { frame(sock, 1, Buffer.from(JSON.stringify(o), "utf8")); } catch {} }

const sv = net.createServer((sock) => {
  sock.on("error", () => {});
  let raw = Buffer.alloc(0);
  const head = (d) => {
    raw = Buffer.concat([raw, d]);
    const at = raw.indexOf("\\r\\n\\r\\n");
    if (at < 0) return;
    sock.removeListener("data", head);
    if (!/sec-websocket-key: */i.test(raw.subarray(0, at).toString("latin1"))) {
      send200(sock, "glyphos pi bridge " + state); // curl: is it up?
      return;
    }
    const key = /sec-websocket-key: *([^\\r\\n]+)/i.exec(raw.subarray(0, at).toString("latin1"));
    const accept = crypto.createHash("sha1").update(key[1] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
    sock.write("HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: " + accept + "\\r\\n\\r\\n");
    attach(sock, raw.subarray(at + 4));
  };
  sock.on("data", head);
});

// A copy holding the port before us is an old version (the app restarts the bridge whenever it
// meets an old protocol). The pid file is not always to be trusted - some other process may have
// written it - so the old copies are looked for in /proc and stopped, then the port is taken:
// the bridge the app talks to is the one the app itself carries.
function stopOthers() {
  let pids = [];
  try { pids = readdirSync("/proc"); } catch { return; }
  for (const p of pids) {
    const n = Number(p);
    if (!n || n === process.pid) continue;
    try { if (readFileSync("/proc/" + p + "/cmdline", "utf8").includes("bridge.mjs")) process.kill(n); } catch {}
  }
}
let tries = 3, served = false;
sv.on("error", (e) => {
  if (e.code === "EADDRINUSE" && tries-- > 0) { stopOthers(); setTimeout(() => sv.listen(PORT, HOST), 1500); return; }
  console.log("bridge: " + e.message);
  process.exit(1);
});
sv.on("listening", () => { if (served) return; served = true; startPi(); console.log("glyphos pi bridge on " + HOST + ":" + PORT); });
sv.listen(PORT, HOST);

function send200(sock, body) { sock.write("HTTP/1.1 200 OK\\r\\nContent-Type: text/plain\\r\\n\\r\\n" + body); sock.end(); }
`;
