/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * GlyphOS - text in display lists.
 *
 * A font is a lookup from a code point to packed 4-bit glyph pixels: on the
 * G1, the fonts already in its flash. Each glyph a screen uses becomes a
 * read-only image resource (no copy), and a string is a run of image calls,
 * so text moves like anything else in a list.
 */
#ifndef GX_TEXT_H_
#define GX_TEXT_H_

#include <stdint.h>

#include "../core/gx_build.h"
#include "../core/gx_list.h"

struct gx_font {
	/* Packed pixels of `code`, `*w` px wide (rows of (w+1)/2 bytes), `*h` tall; NULL if none. */
	const uint8_t *(*lookup)(uint16_t code, int *w, int *h);
	uint8_t id;      /* tells fonts apart in the glyph cache */
	uint8_t height;
	uint8_t spacing; /* px between glyphs */
};

/* Where text goes, and how it gets there: Glyph's Tween on a position. */
struct gx_move {
	struct gx_timing timing;
	enum gx_curve curve;
	int16_t dx0, dy0; /* offset at the start */
	int16_t dx1, dy1; /* offset at the end (usually 0, 0) */
	bool active;
};

static inline struct gx_move gx_still(void) { return (struct gx_move){{1, 0}, GX_LINEAR, 0, 0, 0, 0, false}; }
static inline struct gx_move gx_slide(struct gx_timing t, enum gx_curve c, int dx0, int dy0, int dx1, int dy1)
{
	return (struct gx_move){t, c, (int16_t)dx0, (int16_t)dy0, (int16_t)dx1, (int16_t)dy1, true};
}
struct gx_coord gx_mx(const struct gx_move *m, int x);
struct gx_coord gx_my(const struct gx_move *m, int y);

/* Glyph images live in resource slots [first, first + count). */
struct gx_glyphs {
	struct gx_ctx *ctx;
	uint16_t first, count, used;
	uint32_t key[128];
};

void gx_glyphs_init(struct gx_glyphs *g, struct gx_ctx *c, uint16_t first, uint16_t count);
/* Forget every glyph (before building a new screen from scratch). */
void gx_glyphs_reset(struct gx_glyphs *g);

/* The next letter of `s`, and `s` moved past it: a byte (ASCII, Latin-1), or a letter beyond
 * ASCII written as UTF-8 (two bytes, up to U+07FF: Cyrillic), as text from the phone's
 * notifications comes. */
uint16_t gx_next_char(const char **s);
int gx_text_width(const struct gx_font *f, const char *s);
/* Draws `s` with its top-left at x, y (moved by `m`). Returns the width. */
int gx_dl_text(struct gx_dl *d, struct gx_glyphs *g, const struct gx_font *f, const char *s, int x, int y,
	       const struct gx_move *m, uint8_t brightness, const struct gx_opts *o);

#endif
