// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The glyphOS app API: what an app is, and what it can do.
 *
 * An app is a folder under apps/ with an `app.ts` whose default export is an
 * `App`. On the glasses it has a page after the Dashboard and Status (held, it opens the app);
 * open, both bars are the app's (tap, double tap, hold). It runs here, on the computer (later on the phone too); the glasses
 * only show what it draws and send back the taps made while it is on show.
 *
 *   import type { App } from "../../runtime/src/api.ts";
 *   export default {
 *     name: "Hello",
 *     start(ui) { ui.show(ui.screen().header("Hello").text("Hi", 320, 80, { center: true })); },
 *     input(gesture, ui) { ... },
 *   } satisfies App;
 */
import type { CfwSession, DisplayList, Expr } from "@gabrielevierti/glyph/cfw";

/**
 * What the wearer does on either bar while the app is on show: a tap or a double tap. The long
 * press is never the app's: the right bar held is Juno, glyphOS's assistant, listening over the
 * app; the left bar held goes back to the app's page. ("hold" and "release" stay in the type for
 * old apps; the glasses no longer send them.)
 */
export type Gesture = "tap" | "double" | "hold" | "release";
export type Curve = "linear" | "smoothstep" | "inQuad" | "outQuad" | "inOutQuad" | "inCubic" | "outCubic" | "inOutCubic";
export type Coord = number | Expr;
export type Font = "text" | "small" | "digits" | "clock" | "read";

export interface TextOptions {
  /**
   * "text": 26 px rows, all of ASCII. "small": 16 px, for labels in capitals.
   * "digits": 39 px, digits : - . % and space. "clock": 76 px, digits and :.
   * Text goes to the glasses a character at a time, each kept there, so new
   * text (a timer every second, a new slide) costs a few bytes, not an image.
   */
  font?: Font;
  /** 0 to 15. Default 15. */
  level?: number;
  /** Centre the text on x instead of starting it there. */
  center?: boolean;
  /** Align its right edge on x. */
  right?: boolean;
  /** Only this window of it shows (it can move: give Exprs). */
  clip?: { x: Coord; y: Coord; width: Coord; height: Coord };
  /** Stays put while the first screen rises in. */
  fixed?: boolean;
}

/** A screen being built: Glyph CFW's list, with text and motion made short. */
export interface Screen {
  /**
   * The list itself, for everything Glyph CFW can draw (copies, nested lists,
   * images...). What is drawn on it directly does not rise in with the rest.
   */
  readonly list: DisplayList;
  text(text: string, x: Coord, y: Coord, options?: TextOptions): Screen;
  box(x: Coord, y: Coord, width: number, height: number,
      style?: { fill?: number; border?: number; radius?: number; clip?: TextOptions["clip"] }): Screen;
  line(x0: Coord, y0: Coord, x1: Coord, y1: Coord, level?: number): Screen;
  /**
   * The top bar every glyphOS screen has: a bright dot and `title` (in small
   * capitals) on the left, `right` on the right (default: the time).
   * The content goes from y = 44 to 180.
   */
  header(title: string, right?: string): Screen;
  /** A row of hints at the bottom, as the glasses draw theirs: [gesture, what it does] pairs. */
  hints(...pairs: [string, string][]): Screen;
}

export interface UI {
  readonly width: 640;
  readonly height: 200;
  /**
   * A new, empty screen. The first one of the app rises into place. `slide`: a new page, 1 the
   * next (it comes in from the right as the one on show goes out to the left), -1 the one before:
   * as the glasses' own pages turn. The top bar and the hints stay put.
   */
  screen(slide?: -1 | 0 | 1): Screen;
  /** Show it: the glasses play its motion from now on, by themselves. */
  show(screen: Screen): void;
  /** A number that moves: from `from` to `to` over `ms`, after `delay`, on the glasses' own clock. */
  move(from: number, to: number, ms: number, options?: { delay?: number; curve?: Curve }): Expr;
  /**
   * A number that swings between `from` and `to` and back, every `period` ms, smoothly, on the
   * glasses' own clock (for `lasting` ms, then still). `phase` shifts it (ms): waves, bouncing dots.
   */
  wave(from: number, to: number, period: number, options?: { phase?: number; lasting?: number }): Expr;
  /** The width text will take. */
  measure(text: string, font?: Font): number;
  /** `text` broken into lines at most `width` px wide (words kept whole when they fit). */
  wrap(text: string, width: number, font?: Font): string[];
  /** Calls `fn` every `ms` while this app is on show (stopped when it is left). */
  every(ms: number, fn: () => void): void;
  /** A notification: on the Dashboard, under this app's name. Works when the app is not on show too. */
  notify(text: string): void;
  /** The microphone on or off, without holding (a transcript that runs on its own). */
  listen(on: boolean): void;
  /** Opens another tab on the glasses (0 the glasses' own pages, 1.. the apps), e.g. the Navigator. */
  open(appName: string): void;
  /** The glasses' apps, by name (what open() takes). */
  apps(): string[];
  /** Glyph CFW's session, for anything beyond the above. */
  readonly session: CfwSession;
}

export interface App {
  /** The app's name, a few letters: its top bar shows it (in the user's language, lang.ts). */
  name: string;
  /** The app came on show: draw it. */
  start(ui: UI): void | Promise<void>;
  /** A tap or a double tap while it is on show. */
  input?(gesture: Gesture, ui: UI): void | Promise<void>;
  /** The head went up (looking up) or down, while it is on show. */
  head?(up: boolean, ui: UI): void;
  /** It went away. Timers from `every` stop by themselves. */
  stop?(): void;
  /** It needs a computer (it runs programs or reads the Mac): not in the phone app. */
  desktop?: boolean;
  /** false: no page of its own among the glasses' pages (Juno or the phone opens it: the Navigator). */
  page?: boolean;
  /** It listens (Translate, Transcribe): the microphone turned off when it goes (on with ui.listen). */
  talks?: boolean;
  /** The glasses' microphone: 16 kHz mono, 20 ms at a time, while it is on (ui.listen). */
  audio?(pcm: Int16Array, ui: UI): void;
  /** What it adds to Juno: what Juno can do with it, how to ask, and its own commands. */
  juno?: JunoAbility;
}

type Langs = "it" | "es" | "fr" | "de" | "pt";
/**
 * An app's part in Juno. `does` is what "cosa sai fare?" lists for it (a line each, English at
 * least; the user's language when given). `say`: how to ask, as examples. `handle`: its own
 * commands, asked before Juno's model: an answer (and a list, a table, a chart to show), or null
 * when the question is not its. Juno is extended app by app: an app that comes with `juno` is
 * known to Juno the moment it is loaded.
 */
export interface JunoAbility {
  does: { en: string[] } & Partial<Record<Langs, string[]>>;
  say?: { en: string[] } & Partial<Record<Langs, string[]>>;
  handle?(question: string, lang: string): Promise<JunoReply | null>;
}
export interface JunoReply {
  answer: string;
  /** Put this app on show after the answer. */
  open?: boolean;
  /** A list, a table, a chart, rings: drawn as well as said (visual.ts). */
  visual?: Visual;
  /** For Juno's memory (searchable). */
  tags?: string[];
}
import type { Visual } from "./visual.ts";
