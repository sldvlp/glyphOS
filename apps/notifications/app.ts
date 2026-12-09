// SPDX-License-Identifier: GPL-3.0-or-later
// Notifications: every one on hand, the newest first: the phone's (those already in its
// notification list when the glasses connected, and the new ones), the timer's, the apps'. One the
// phone clears goes away here too.
//   List: tap the next one, double tap reads it whole.
//   Reading: tap the next page (after the last, the list), double tap back to the list.
import type { App, UI } from "../../runtime/src/api.ts";
import { notices, type Notice } from "../../runtime/src/dashboard.ts";

const WIDTH = 560, ROWS = 3, LINES = 4;
let sel = 0;
let reading: Notice | null = null;
let pages: string[][] = [];
let page = 0;
let view: UI | null = null;
let turn: -1 | 0 | 1 = 0; // the next draw is a new page: it slides in (ui.screen)
const page_ = (ui: UI) => { const t = turn; turn = 0; return ui.screen(t); };
let off: (() => void) | null = null;

const ago = (at: number) => {
  const m = Math.round((Date.now() - at) / 60_000);
  return m < 1 ? "now" : m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h` : `${Math.floor(m / 1440)} d`;
};

function draw(ui: UI, dir = 0): void {
  const list = notices.list;
  if (reading) {
    const s = page_(ui).header(reading.app.slice(0, 26), pages.length > 1 ? `${page + 1} / ${pages.length}` : ago(reading.at).toUpperCase());
    pages[page].forEach((l, i) => s.text(l, dir ? ui.move(40 + dir * 36, 40, 300, { delay: i * 40, curve: "outCubic" }) : 40, 48 + i * 30, { level: 15 }));
    ui.show(s);
    return;
  }
  const s = page_(ui).header("Notifications", list.length ? `${sel + 1} / ${list.length}` : "");
  if (!list.length) {
    s.text("All clear", 320, 70, { center: true });
    s.text("the phone's notifications come here as they arrive", 320, 104, { center: true, font: "small", level: 7 });
    ui.show(s);
    return;
  }
  sel = Math.min(sel, list.length - 1);
  const first = Math.max(0, Math.min(sel - 1, list.length - ROWS));
  list.slice(first, first + ROWS).forEach((n, i) => {
    const k = first + i, y = 42 + i * 47, on = k === sel;
    if (on) s.box(30, y - 2, 580, 44, { fill: 2, border: 12, radius: 10 });
    s.text(n.app.toUpperCase().slice(0, 30), 44, y + 2, { font: "small", level: on ? 12 : 6 });
    s.text(ago(n.at).toUpperCase(), 596, y + 2, { font: "small", right: true, level: on ? 9 : 5 });
    s.text(ui.wrap(n.text, 540, "small")[0] ?? "", 44, y + 21, { font: "small", level: on ? 15 : 8 });
  });
  ui.show(s);
}

export default {
  name: "Notifications",
  // What Juno can do with it ("cosa sai fare?" lists it).
  juno: {
    does: {"en": ["Reads your notifications, as a list"], "it": ["Legge le sue notifiche, in elenco"]},
    say: {"en": ["read my notifications"], "it": ["leggimi le notifiche"]},
  },
  start(ui) {
    view = ui;
    reading = null;
    sel = 0;
    draw(ui);
    const update = () => {
      if (!view) return;
      if (reading && !notices.list.includes(reading)) reading = null; // cleared on the phone
      draw(view);
    };
    notices.listeners.add(update);
    off = () => notices.listeners.delete(update);
    ui.every(60_000, () => draw(ui)); // "3 min" ago moves on
  },
  input(gesture, ui) {
    const list = notices.list;
    if (reading) {
      if (gesture === "double" || page + 1 >= pages.length) { reading = null; turn = -1; draw(ui); return; }
      page++;
      turn = 1;
      draw(ui);
      return;
    }
    if (!list.length) return;
    if (gesture === "tap") { sel = (sel + 1) % list.length; draw(ui); }
    else if (gesture === "double") {
      reading = list[sel];
      const lines = ui.wrap(reading.text, WIDTH);
      pages = [];
      for (let i = 0; i < lines.length; i += LINES) pages.push(lines.slice(i, i + LINES));
      if (!pages.length) pages = [["(no text)"]];
      page = 0;
      turn = 1;
      draw(ui);
    }
  },
  stop() {
    view = null;
    off?.();
    off = null;
  },
} satisfies App;
