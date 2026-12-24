// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The fonts, on both sides: shell/fonts_inter.c (the firmware) and runtime/fonts/inter.json
 * (the host runtime) are made by tools/mkfont.py from the same tables — they must hold exactly
 * the same letters, ASCII and Latin-1 and Cyrillic. And the Cyrillic letters must be there.
 *
 *   make check-fonts     (or: node tests/check_fonts.mjs)
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url)); // .../glyphOS/tests/
const root = `${here}/..`;
const read = p => readFileSync(`${root}/${p}`, "utf8");

const c = read("shell/fonts_inter.c");
const json = JSON.parse(read("runtime/fonts/inter.json"));

let fails = 0;
const check = (ok, what) => { if (!ok) { console.error(what); fails++; } };

// The C tables: {code, w, off} entries inside `static const struct glyph NAME_glyphs[..] = {..};`
const cFonts = {};
for (const m of c.matchAll(/static const struct glyph (\w+)_glyphs\[\d+\] = \{([\s\S]*?)\};/g)) {
  cFonts[m[1]] = new Set([...m[2].matchAll(/\{(\d+), (\d+), \d+\},/g)].map(g => Number(g[1])));
}
check(Object.keys(json.fonts).sort().join() === Object.keys(cFonts).sort().join(),
  `the two outputs have different fonts: ${Object.keys(json.fonts)} vs ${Object.keys(cFonts)}`);
for (const name of Object.keys(cFonts)) {
  const j = new Set(Object.keys(json.fonts[name]?.glyphs ?? {}).map(Number));
  const missing = [...cFonts[name]].filter(x => !j.has(x));
  const extra = [...j].filter(x => !cFonts[name].has(x));
  check(!missing.length && !extra.length,
    `${name}: inter.json misses ${missing.map(x => x.toString(16))}, has extra ${extra.map(x => x.toString(16))}`);
  // The widths agree too: the runtime measures with them, the glasses draw with these.
  for (const m of c.matchAll(new RegExp(`static const struct glyph ${name}_glyphs\\[\\d+\\] = \\{([\\s\\S]*?)\\};`, "g"))) {
    for (const g of m[1].matchAll(/\{(\d+), (\d+), \d+\},/g)) {
      check(json.fonts[name]?.glyphs[g[1]]?.[0] === Number(g[2]), `${name}: width of U+${Number(g[1]).toString(16)} differs`);
    }
  }
}

// The Cyrillic promise: Russian (with ё), Ukrainian, Belarusian, Serbian (U+0400–U+045F) and Ґ ґ.
const cyrillic = [...Array.from({ length: 0x60 }, (_, i) => 0x400 + i), 0x490, 0x491];
for (const name of ["text", "small", "read"]) {
  for (const code of cyrillic) {
    check(cFonts[name]?.has(code), `${name}: no glyph for Cyrillic U+${code.toString(16)}`);
  }
}
for (const name of ["digits", "clock"]) {
  check(!cyrillic.some(code => cFonts[name]?.has(code)), `${name}: holds Cyrillic, it should not`);
}

// And the letters that were there before, still there: ASCII, Latin-1.
for (const name of ["text", "small", "read"]) {
  for (let code = 0x20; code <= 0x7e; code++) check(cFonts[name]?.has(code), `${name}: no glyph for U+${code.toString(16)}`);
  for (let code = 0xa1; code < 0x100; code++) if (code !== 0xad) check(cFonts[name]?.has(code), `${name}: no glyph for U+${code.toString(16)}`);
}

if (fails) {
  console.error(`check_fonts: ${fails} fail(s)`);
  process.exit(1);
}
console.log("check_fonts: ok");
