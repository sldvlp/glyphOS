// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Juno's panel drawn: what visual.ts lays out (a table, a chart, a recipe, facts, a list) turned
 * into the few drawing ops the glasses' panel takes (link v2, L2_JUNO_DRAW), so it shows inside
 * Juno's own panel, over whatever is on show, on both lenses — no app, the Dashboard underneath.
 *
 * The panel is drawn by the firmware (shell/system.c): a black box along the bottom, "JUNO" and
 * its sign on the first row, then this. The host says how tall it should be.
 */
import type { Coord, Font, Screen, TextOptions, UI } from "./api.ts";
import { tr } from "./lang.ts";
import { ascii, measure, utf8, wrap } from "./ui.ts";
import { drawVisual, pageSize, visualPages, type Visual } from "./visual.ts";

/** The panel, as the firmware draws it (JUNO_X0/X1, JUNO_BOTTOM in shell/system.c). */
const BOTTOM = 196;
/** The first row (the label and the sign) before what is drawn. */
const LABEL = 30;
/** The whole lens bar its top row: a drawing has all the room there is. */
const MAX_HEIGHT = 190;
/** Where the drawing ends, above the panel's bottom edge. */
const FOOT = 6;
const X0 = 24, X1 = 616;

type Op = number[];

/** A screen that records what is drawn on it, instead of sending it to an app's tab. */
class PanelScreen implements Screen {
  readonly ops: Op[] = [];
  // Apps draw through Glyph CFW; the panel has no list of its own.
  get list(): never { throw new Error("the panel has no display list"); }

  private at(c: Coord): number {
    return typeof c === "number" ? Math.round(c) : 0; // the panel does not move: an Expr is where it starts
  }

  text(text: string, x: Coord, y: Coord, options: TextOptions = {}): Screen {
    const font: Font = options.font ?? "text";
    if (font === "digits" || font === "clock") return this; // not in the panel: the reading font instead
    // In the user's language, as everything on the lenses is (lang.ts).
    const t = ascii(tr(text));
    if (!t.trim()) return this;
    const level = Math.max(0, Math.min(15, options.level ?? 15));
    const w = measure(t, font);
    let at = this.at(x);
    if (options.center) at -= Math.round(w / 2);
    else if (options.right) at -= w;
    const bytes = utf8(t, 80); // UTF-8, at a whole letter (the panel's line holds 88)
    this.ops.push([1, at & 255, at >> 8, this.at(y), font === "small" ? 1 : font === "text" ? 2 : 0, level, bytes.length, ...bytes]);
    return this;
  }

  box(x: Coord, y: Coord, width: number, height: number, style: { fill?: number; border?: number; radius?: number } = {}): Screen {
    const level = Math.max(0, Math.min(15, style.fill ?? style.border ?? 15));
    const w = Math.max(0, Math.round(width)), h = Math.max(0, Math.round(height));
    if (!w || !h || !level) return this;
    const at = this.at(x), yy = this.at(y);
    if (style.fill === undefined && style.border !== undefined) {
      // An outline: its four sides, each a box one pixel thick.
      this.ops.push([2, at & 255, at >> 8, yy, w & 255, w >> 8, 1, level]);
      this.ops.push([2, at & 255, at >> 8, yy + h - 1, w & 255, w >> 8, 1, level]);
      this.ops.push([2, at & 255, at >> 8, yy, 1, 0, h, level]);
      this.ops.push([2, (at + w - 1) & 255, (at + w - 1) >> 8, yy, 1, 0, h, level]);
      return this;
    }
    this.ops.push([2, at & 255, at >> 8, yy, w & 255, w >> 8, h, level]);
    return this;
  }

  line(x0: Coord, y0: Coord, x1: Coord, y1: Coord, level = 15): Screen {
    const a = this.at(x0), b = this.at(y0), c = this.at(x1), d = this.at(y1);
    this.ops.push([3, a & 255, a >> 8, b, c & 255, c >> 8, d, Math.max(0, Math.min(15, level))]);
    return this;
  }

  // The panel draws its own top row ("JUNO", the sign, the page count): an app's header is not used.
  header(): Screen { return this; }
  hints(): Screen { return this; }
}

/** The UI a drawing needs: how wide text is, and how it breaks into lines. */
const panelUi = {
  width: 640, height: 200,
  measure: (t: string, f?: Font) => measure(t, f),
  wrap: (t: string, w: number, f?: Font) => wrap(t, w, f),
} as unknown as UI;

/** The drawing's title goes on the panel's own first row, beside "JUNO": no row of its own. */
const TITLE_X = 80, TITLE_W = 430;

/**
 * How many pages a drawing takes in the panel, and how tall the panel is for it. The panel is as
 * tall as the drawing needs, no taller (a four-row table does not cover the whole lens).
 */
export function panelPages(v: Visual, caption: string[] = []): { pages: number; height: number } {
  const height = Math.min(MAX_HEIGHT, BOTTOM - 20);
  const top = contentTop(height, v, caption);
  return { pages: visualPages(v, panelUi, top, BOTTOM - FOOT), height };
}

/** Where the drawing starts inside a panel `height` tall: under the label row and the words. */
function contentTop(height: number, v: Visual, caption: string[]): number {
  return BOTTOM - height + LABEL + caption.length * 17;
}

/**
 * The panel's drawing for page `p`: the ops, and how tall the panel must be. `caption`: the
 * answer's words over it (short ones; a long answer has pages of its own before this).
 */
export function drawPanel(v: Visual, p: number, caption: string[] = []): { ops: Uint8Array; height: number } {
  const full = Math.min(MAX_HEIGHT, BOTTOM - 20);
  const top = contentTop(full, v, caption);
  // How much of it goes on a page is settled at the panel's full height, and kept while it shrinks:
  // otherwise a shorter panel would hold fewer rows than the pages were counted for.
  const per = pageSize(v, top, BOTTOM - FOOT);
  // Laid out at its tallest, to see how far down this page really goes...
  const probe = new PanelScreen();
  drawVisual(probe, panelUi, v, p, top, BOTTOM - FOOT, per);
  const low = probe.ops.reduce((y, o) => Math.max(y, lowest(o)), top);
  // ...then the panel only as tall as that needs: a two-row table does not cover the whole lens.
  const above = LABEL + caption.length * 17;
  const height = Math.min(full, Math.max(LABEL + 12, above + (low - top) + FOOT));
  const s = new PanelScreen();
  const y0 = BOTTOM - height, head = y0 + LABEL;
  // The title on the panel's first row, beside "JUNO" (the firmware draws that and the sign).
  if (v.title) s.text(cut(v.title.toUpperCase(), TITLE_W, "small"), TITLE_X, y0 + 10, { font: "small", level: 7 });
  caption.forEach((line, i) => s.text(line, X0, head + i * 17, { font: "small", level: 10 }));
  drawVisual(s, panelUi, v, p, BOTTOM - height + above, BOTTOM - FOOT, per);
  return { ops: Uint8Array.from(s.ops.flat()), height };
}

/** The lowest pixel an op reaches (to size the panel). */
function lowest(o: Op): number {
  if (o[0] === 1) return o[3] + (o[4] === 1 ? 16 : o[4] === 2 ? 26 : 19);
  if (o[0] === 2) return o[3] + o[6];
  return Math.max(o[3], o[6]);
}

/** `t` cut to `width` px. */
function cut(t: string, width: number, font: Font): string {
  if (measure(t, font) <= width) return t;
  let x = t;
  while (x.length > 1 && measure(`${x}...`, font) > width) x = x.slice(0, -1);
  return `${x.trimEnd()}...`;
}

/** The answer's words as the panel's short caption over a drawing, if they fit in two lines. */
export function captionOf(text: string): string[] {
  const t = text.trim();
  if (!t) return [];
  const lines = wrap(t, X1 - X0, "small");
  return lines.length <= 2 ? lines : [];
}
