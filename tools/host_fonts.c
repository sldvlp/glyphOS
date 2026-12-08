/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * The firmware's font lookups, on the computer, for tools/shell_preview.
 * The font tables themselves come from the firmware's src/fonts/gui_fonts.c,
 * which this repository does not carry: `make shell FW=<path to Even-G1-Firmware>`.
 */
#include <stddef.h>
#include <stdint.h>

struct font_glyph_idx { uint16_t code; uint8_t width; uint8_t pad; };
extern const uint8_t font26_bitmap[], font39_bitmap[], font_c_bitmap[];
extern const struct font_glyph_idx font26_index[], font39_index[], font_c_index[];
extern const int font26_glyph_count, font39_glyph_count, font_c_glyph_count;

static const uint8_t *find(const struct font_glyph_idx *idx, int n, const uint8_t *bmp, int h, uint16_t code,
			   int *w, int *hh)
{
	size_t off = 0;
	for (int i = 0; i < n; i++) {
		if (idx[i].code == code) {
			*w = idx[i].width * 2;
			*hh = h;
			return bmp + off;
		}
		off += (size_t)idx[i].width * h;
	}
	return NULL;
}

const uint8_t *font26_lookup(uint16_t c, int *w, int *h) { return find(font26_index, font26_glyph_count, font26_bitmap, 26, c, w, h); }
const uint8_t *font39_lookup(uint16_t c, int *w, int *h) { return find(font39_index, font39_glyph_count, font39_bitmap, 39, c, w, h); }
const uint8_t *font_c_lookup(uint16_t c, int *w, int *h) { return find(font_c_index, font_c_glyph_count, font_c_bitmap, 32, c, w, h); }
