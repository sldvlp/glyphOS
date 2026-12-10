// SPDX-License-Identifier: GPL-3.0-or-later
// Juno's card: what Juno drew with its answer (a table, a chart, a recipe, facts, a long list),
// over the whole lens, on both lenses alike. Juno opens it with the answer; closed, the glasses go
// back to what was on show before it.
//   Tap: the next page (on the last: close). Double tap: the page before (on the first: close).
//   The right bar held: Juno listens over it; a new drawing comes on it, an answer in words closes it.
// Juno itself is runtime/src/juno.ts: this only draws its last answer.
import type { App, UI } from "../../runtime/src/api.ts";
import { juno } from "../../runtime/src/juno.ts";
import { drawVisual, visualPages } from "../../runtime/src/visual.ts";

const WIDTH = 560, LINES = 5;
let page = 0;
let closing = false;

/** `text` cut to `width` px. */
function cut(ui: UI, text: string, width: number): string {
  if (ui.measure(text, "small") <= width) return text;
  let t = text;
  while (t.length > 1 && ui.measure(`${t}...`, "small") > width) t = t.slice(0, -1);
  return `${t.trimEnd()}...`;
}

/**
 * The pages: a short answer (a line) under the header of each page of the drawing; a longer one
 * on pages of its own (the reading font, five lines a page), before it.
 */
function layout(ui: UI) {
  const v = juno.visual;
  const words = juno.reply.trim();
  const caption = v && words && ui.measure(words, "small") <= WIDTH ? words : "";
  const text: string[][] = [];
  if (words && !caption) {
    const lines = ui.wrap(words, WIDTH, "read");
    for (let i = 0; i < lines.length; i += LINES) text.push(lines.slice(i, i + LINES));
  }
  const top = caption ? 62 : 46;
  const drawn = v ? visualPages(v, ui, top) : 0;
  return { caption, text, top, drawn, pages: Math.max(1, text.length + drawn) };
}

function draw(ui: UI, slide: -1 | 0 | 1 = 0): void {
  const v = juno.visual;
  const at = layout(ui);
  page = Math.max(0, Math.min(page, at.pages - 1));
  const s = ui.screen(slide);
  s.header(cut(ui, v?.title || "Juno", 430), at.pages > 1 ? `${page + 1} / ${at.pages}` : undefined);
  if (page < at.text.length) {
    at.text[page].forEach((l, i) => s.text(l, 40, 46 + i * 23, { font: "read", level: 15 }));
  } else if (v) {
    if (at.caption) s.text(at.caption, 40, 40, { font: "small", level: 10 });
    drawVisual(s, ui, v, page - at.text.length, at.top);
  }
  s.hints(["tap", page + 1 < at.pages ? "next" : "close"], ["double", page > 0 ? "back" : "close"]);
  ui.show(s);
}

/** Back to what was on show before the card (an app, or the glasses' own pages). */
function close(ui: UI): void {
  if (closing) return;
  closing = true;
  ui.open(juno.cardBack || "Dashboard");
}

export default {
  name: "Juno",
  // Not among the pages: Juno opens it, with an answer to show.
  page: false,
  juno: {
    does: {
      en: ["Tables, charts, recipes and facts drawn over the whole lens, with the answer"],
      it: ["Tabelle, grafici, ricette e dati disegnati su tutta la lente, con la risposta"],
      es: ["Tablas, gráficos, recetas y datos dibujados en toda la lente, con la respuesta"],
      fr: ["Tableaux, graphiques, recettes et chiffres dessinés sur tout le verre, avec la réponse"],
      de: ["Tabellen, Diagramme, Rezepte und Fakten auf dem ganzen Glas, mit der Antwort"],
      pt: ["Tabelas, gráficos, receitas e dados desenhados em toda a lente, com a resposta"],
    },
  },
  start(ui) {
    page = 0;
    closing = false;
    juno.cardShown({
      redraw: () => { page = 0; closing = false; draw(ui); },
      close: () => close(ui),
    });
    draw(ui);
  },
  input(gesture, ui) {
    const { pages } = layout(ui);
    if (gesture === "tap") {
      if (page + 1 < pages) { page++; draw(ui, 1); } else close(ui);
    } else if (gesture === "double") {
      if (page > 0) { page--; draw(ui, -1); } else close(ui);
    }
  },
  stop() {
    juno.cardShown(null);
  },
} satisfies App;
