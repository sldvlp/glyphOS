/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * The text path: what gx_next_char reads (ASCII, Latin-1, UTF-8 up to U+07FF: Cyrillic)
 * and the glyphs the fonts have for it.
 *
 *   make test-text
 */
#include <stdio.h>
#include <string.h>

#include "../shell/fonts.h"
#include "../shell/gx_text.h"

static int fails;

#define check(cond, ...) ((void)((cond) ? 0 : (fprintf(stderr, __VA_ARGS__), fprintf(stderr, "\n"), fails++)))

static void code_is(const char *s, uint16_t want, size_t skip)
{
	const char *p = s;
	uint16_t got = gx_next_char(&p);
	check(got == want && (size_t)(p - s) == skip, "'%s': read U+%04X, %zu bytes; wanted U+%04X, %zu", s, got,
	      (size_t)(p - s), want, skip);
}

/* Every code of `set` has a glyph in `f` (wide, of the right height); `none` has none of them. */
static void has_glyphs(const struct gx_font *f, const char *label, const uint16_t *set, size_t n, bool want)
{
	for (size_t i = 0; i < n; i++) {
		int w = 0, h = 0;
		const uint8_t *px = f->lookup(set[i], &w, &h);
		if (want) {
			check(px && w > 0 && h == f->height, "%s: no glyph for U+%04X", label, set[i]);
		} else {
			check(!px, "%s: glyph where there should be none: U+%04X", label, set[i]);
		}
	}
}

int main(void)
{
	/* What one string is made of. */
	code_is("A", 'A', 1);
	code_is("\xe8", 0xE8, 1);          /* Latin-1 as one byte */
	code_is("\xc3\xa8", 0xE8, 2);      /* Latin-1 as UTF-8 */
	code_is("\xc2\xa0", 0xA0, 2);
	code_is("\xd0\x9f", 0x41F, 2);     /* П */
	code_is("\xd0\xaf", 0x42F, 2);     /* Я */
	code_is("\xd1\x8f", 0x44F, 2);     /* я */
	code_is("\xd0\x91", 0x411, 2);     /* Б */
	code_is("\xd1\x91", 0x451, 2);     /* ё */
	code_is("\xd0\xb6", 0x436, 2);     /* ж */
	code_is("\xd2\x91", 0x491, 2);     /* ґ */
	code_is("\xd0", 0xD0, 1);          /* a lead byte cut at the end: read as one byte, no overrun */

	/* The letters the glasses promise: ASCII, Latin-1 and Cyrillic, in the three reading fonts. */
	static uint16_t ascii_set[0x7F - 0x20 + 1], latin_set[0x100 - 0xA1], cyr_set[0x60 + 2];
	size_t na = 0, nl = 0, nc = 0;
	for (uint16_t c = 0x20; c <= 0x7E; c++) {
		ascii_set[na++] = c;
	}
	for (uint16_t c = 0xA1; c < 0x100; c++) {
		if (c != 0xAD) {
			latin_set[nl++] = c;
		}
	}
	for (uint16_t c = 0x400; c < 0x460; c++) {
		cyr_set[nc++] = c;
	}
	cyr_set[nc++] = 0x490;
	cyr_set[nc++] = 0x491;

	const struct gx_font *reading[3] = {&glyphos_font_text, &glyphos_font_small, &glyphos_font_read};
	for (size_t i = 0; i < 3; i++) {
		has_glyphs(reading[i], "reading", ascii_set, na, true);
		has_glyphs(reading[i], "latin-1", latin_set, nl, true);
		has_glyphs(reading[i], "cyrillic", cyr_set, nc, true);
	}
	has_glyphs(&glyphos_font_digits, "digits", cyr_set, nc, false);
	has_glyphs(&glyphos_font_clock, "clock", cyr_set, nc, false);
	has_glyphs(&glyphos_font_digits, "digits", latin_set, nl, false);

	/* Words measure and draw the Cyrillic letters, not blanks: every letter of the alphabet. */
	const char *hello = "Привет, мир!";
	int w = gx_text_width(&glyphos_font_text, hello);
	check(w > 0, "width of \"%s\": %d", hello, w);
	int sum = 0;
	for (const char *s = hello; *s;) {
		int gw = 0, gh = 0;
		if (glyphos_font_text.lookup(gx_next_char(&s), &gw, &gh)) {
			sum += gw + glyphos_font_text.spacing;
		}
	}
	check(w == sum - glyphos_font_text.spacing, "width of \"%s\": %d, letters: %d", hello, w, sum);
	char all[3 * (nc - 2) + 1];
	size_t k = 0;
	for (size_t i = 2; i < nc; i++) { /* А..я and the rest, as UTF-8 */
		all[k++] = (char)(0xC0 | (cyr_set[i] >> 6));
		all[k++] = (char)(0x80 | (cyr_set[i] & 0x3F));
	}
	all[k] = 0;
	check(gx_text_width(&glyphos_font_read, all) > 0, "the whole alphabet measures: %d",
	      gx_text_width(&glyphos_font_read, all));

	if (fails) {
		fprintf(stderr, "test_text: %d fail(s)\n", fails);
		return 1;
	}
	printf("test_text: ok\n");
	return 0;
}
